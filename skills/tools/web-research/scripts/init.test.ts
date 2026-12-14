import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type Clock,
  ensureEnv,
  init,
  type InitSteps,
  type StackStatus,
  waitForStack,
} from "./init.ts";

const tempEnv = () => {
  const dir = mkdtempSync(join(tmpdir(), "web-init-"));
  return { dir, file: join(dir, ".env") };
};

const secrets = (file: string): Map<string, string> =>
  new Map(
    readFileSync(file, "utf-8")
      .trim()
      .split("\n")
      .map((line) => {
        const [key, value] = line.split("=");
        return [key, value] as [string, string];
      }),
  );

const status = (searxng: string, camofox: string): StackStatus => ({
  searxng,
  camofox,
  camofox_auth: true,
});

const HEALTHY = status("ok", "ok");
const DOWN = status("down: fetch failed", "down: fetch failed");

const UP = ["compose", "up", "-d"];
const RESTART = ["compose", "restart", "searxng"];

const composeCommands = (commands: string[][]) =>
  commands.filter((args) => args[0] === "compose");

const fakeClock = () => {
  const state = { virtual: 0 };
  const clock: Clock = {
    now: () => state.virtual,
    pause: async (ms) => {
      state.virtual += ms;
    },
  };
  return { clock, state };
};

const captureStdout = () => {
  const lines: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  return {
    lines,
    restore: () => {
      process.stdout.write = original;
    },
  };
};

const harness = (
  options: { final?: StackStatus; statusLine?: string } = {},
) => {
  const { file } = tempEnv();
  const commands: string[][] = [];
  const calls = { wait: 0, status: 0 };
  const steps: Partial<InitSteps> = {
    envFile: file,
    run: (args) => {
      commands.push(args);
      return { status: 0, stderr: "" };
    },
    wait: async () => {
      calls.wait++;
      return options.final ?? HEALTHY;
    },
    status: () => {
      calls.status++;
      return `${options.statusLine ?? JSON.stringify(HEALTHY)}\n`;
    },
  };
  return { commands, calls, steps, file };
};

test("ensureEnv: создаёт .env с тремя ключами и правами 0600", () => {
  const { file } = tempEnv();

  const result = ensureEnv(file);

  assert.deepEqual(result, {
    created: true,
    added: ["SEARXNG_SECRET", "CAMOFOX_API_KEY", "CAMOFOX_ADMIN_KEY"],
  });
  const keys = secrets(file);
  assert.equal(keys.size, 3);
  for (const value of keys.values()) assert.match(value, /^[0-9a-f]{48}$/);
  assert.equal(new Set(keys.values()).size, 3);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("ensureEnv: дописывает недостающие ключи, сохраняя значения и 0600", () => {
  const { file } = tempEnv();
  writeFileSync(file, "CAMOFOX_API_KEY=keep\n");
  chmodSync(file, 0o640);

  const result = ensureEnv(file);

  assert.deepEqual(result, {
    created: false,
    added: ["SEARXNG_SECRET", "CAMOFOX_ADMIN_KEY"],
  });
  const keys = secrets(file);
  assert.equal(keys.get("CAMOFOX_API_KEY"), "keep");
  for (const key of ["SEARXNG_SECRET", "CAMOFOX_ADMIN_KEY"])
    assert.match(keys.get(key) ?? "", /^[0-9a-f]{48}$/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("ensureEnv: идемпотентен - полный .env не меняется", () => {
  const { file } = tempEnv();
  ensureEnv(file);
  const first = readFileSync(file, "utf-8");

  assert.deepEqual(ensureEnv(file), { created: false, added: [] });
  assert.deepEqual(ensureEnv(file), { created: false, added: [] });

  assert.equal(readFileSync(file, "utf-8"), first);
});

test("ensureEnv: файл без хвостового перевода строки не склеивает ключи", () => {
  const { file } = tempEnv();
  writeFileSync(file, "CAMOFOX_API_KEY=keep");

  ensureEnv(file);

  const keys = secrets(file);
  assert.equal(keys.get("CAMOFOX_API_KEY"), "keep");
  assert.equal(keys.size, 3);
  assert.ok(readFileSync(file, "utf-8").endsWith("\n"));
});

test("waitForStack: опрашивает до готовности через поддельный clock", async () => {
  const { clock, state } = fakeClock();
  const probes = [DOWN, status("ok", "down: fetch failed"), HEALTHY];
  let probed = 0;

  const result = await waitForStack(
    async () => {
      probed++;
      return probes.shift()!;
    },
    5000,
    clock,
  );

  assert.deepEqual(result, HEALTHY);
  assert.ok(probed >= 1);
  assert.equal(probed, 3);
  assert.equal(state.virtual, 2000);
});

test("waitForStack: таймаут отдаёт последний статус, а не висит", async () => {
  const { clock, state } = fakeClock();
  const never = status("ok", "http-503");
  let probed = 0;

  const result = await waitForStack(
    async () => {
      probed++;
      return never;
    },
    0,
    clock,
  );

  assert.deepEqual(result, never);
  assert.equal(probed, 1);
  assert.equal(state.virtual, 0);
});

test("waitForStack: бюджет кончился между пробами - возврат без лишней паузы", async () => {
  const { clock, state } = fakeClock();
  let probed = 0;

  const result = await waitForStack(
    async () => {
      probed++;
      return DOWN;
    },
    1500,
    clock,
  );

  assert.deepEqual(result, DOWN);
  assert.equal(probed, 3);
  assert.equal(state.virtual, 2000);
});

test("init: up -d без force-recreate, затем restart searxng, ожидание и статус", async () => {
  const { commands, calls, steps, file } = harness();
  const stdout = captureStdout();
  try {
    await init(steps);
  } finally {
    stdout.restore();
  }

  assert.deepEqual(composeCommands(commands), [UP, RESTART]);
  assert.deepEqual(calls, { wait: 1, status: 1 });
  assert.ok(stdout.lines.join("").includes(`created ${file}`));
});

test("init: up -d вызывается всегда - дрейф конфига не прячется", async () => {
  const { commands, steps } = harness();
  const stdout = captureStdout();
  try {
    await init(steps);
    await init(steps);
  } finally {
    stdout.restore();
  }

  assert.deepEqual(composeCommands(commands), [UP, RESTART, UP, RESTART]);
  assert.ok(!commands.some((args) => args.includes("--force-recreate")));
});

test("init: статус печатается из дочернего процесса, а не из своего env", async () => {
  const statusLine = '{"searxng":"ok","camofox":"ok","camofox_auth":true}';
  const { steps } = harness({ statusLine });
  const stdout = captureStdout();
  try {
    await init(steps);
  } finally {
    stdout.restore();
  }

  assert.ok(stdout.lines.join("").includes(statusLine));
});

test("init: стек не поднялся - громкая ошибка после печати статуса", async () => {
  const { calls, steps } = harness({ final: status("ok", "http-503") });
  const stdout = captureStdout();
  try {
    await assert.rejects(init(steps), /did not become healthy/);
  } finally {
    stdout.restore();
  }

  assert.equal(calls.status, 1);
});
