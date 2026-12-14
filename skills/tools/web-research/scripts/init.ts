import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_DIR, sleep } from "./lib/common.ts";
import { ENV_FILE } from "./lib/env.ts";
import { health } from "./health.ts";

const ENV_KEYS = ["SEARXNG_SECRET", "CAMOFOX_API_KEY", "CAMOFOX_ADMIN_KEY"];
const READY_WAIT_MS = 60000;
const READY_POLL_MS = 1000;

export type StackStatus = Awaited<ReturnType<typeof health>>;

export type EnvResult = { created: boolean; added: string[] };

export type StepResult = { status: number | null; stderr?: string | null };

export type InitSteps = {
  envFile: string;
  run: (args: string[], inheritStdio?: boolean) => StepResult;
  wait: () => Promise<StackStatus>;
  status: () => string;
};

export type Clock = {
  now: () => number;
  pause: (ms: number) => Promise<void>;
};

const ready = (status: StackStatus) =>
  status.searxng === "ok" && status.camofox === "ok";

export function ensureEnv(file: string = ENV_FILE): EnvResult {
  const created = !existsSync(file);
  const current = created ? "" : readFileSync(file, "utf-8");
  const present = new Set(
    current
      .split("\n")
      .map((line) => line.split("=")[0].trim())
      .filter(Boolean),
  );
  const added = ENV_KEYS.filter((key) => !present.has(key));
  if (added.length === 0) return { created: false, added };
  const kept =
    current === "" || current.endsWith("\n") ? current : `${current}\n`;
  const generated = added.map(
    (key) => `${key}=${randomBytes(24).toString("hex")}`,
  );
  writeFileSync(file, `${kept}${generated.join("\n")}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return { created, added };
}

function envNote({ created, added }: EnvResult, file: string): string {
  if (created) return `created ${file}`;
  if (added.length > 0) return `patched ${file}: added ${added.join(", ")}`;
  return `exists ${file}`;
}

const defaultRun: InitSteps["run"] = (args, inheritStdio = false) =>
  spawnSync("docker", args, {
    cwd: SCRIPTS_DIR,
    encoding: "utf8",
    stdio: inheritStdio ? "inherit" : "pipe",
  });

const webHealth = (): string => {
  const result = spawnSync(
    process.execPath,
    [join(SCRIPTS_DIR, "web.ts"), "health"],
    { encoding: "utf8" },
  );
  if (result.status !== 0)
    throw new Error(`web health failed: ${(result.stderr ?? "").trim()}`);
  return result.stdout;
};

function step(result: StepResult, command: string): void {
  if (result.status !== 0)
    throw new Error(`${command} failed: ${(result.stderr ?? "").trim()}`);
}

function requireDocker(run: InitSteps["run"]): void {
  if (run(["--version"]).status !== 0)
    throw new Error(
      "docker not found: install Docker Desktop or colima, then rerun web init",
    );
  if (run(["info"]).status !== 0)
    throw new Error(
      "docker daemon is not running: start Docker Desktop or colima, then rerun web init",
    );
}

function composeUp(run: InitSteps["run"]): void {
  step(run(["compose", "up", "-d"], true), "docker compose up -d");
}

function restartSearxng(run: InitSteps["run"]): void {
  step(
    run(["compose", "restart", "searxng"]),
    "docker compose restart searxng",
  );
}

export async function waitForStack(
  probe: () => Promise<StackStatus> = () => health(),
  timeoutMs: number = READY_WAIT_MS,
  clock: Clock = { now: Date.now, pause: sleep },
): Promise<StackStatus> {
  const deadline = clock.now() + timeoutMs;
  for (;;) {
    const status = await probe();
    if (ready(status) || clock.now() >= deadline) return status;
    await clock.pause(READY_POLL_MS);
  }
}

const defaultSteps: InitSteps = {
  envFile: ENV_FILE,
  run: defaultRun,
  wait: () => waitForStack(),
  status: webHealth,
};

export async function init(steps: Partial<InitSteps> = {}): Promise<void> {
  const { envFile, run, wait, status } = { ...defaultSteps, ...steps };
  process.stdout.write(`${envNote(ensureEnv(envFile), envFile)}\n`);
  requireDocker(run);
  composeUp(run);
  restartSearxng(run);
  const final = await wait();
  process.stdout.write(status());
  if (!ready(final))
    throw new Error(
      `web-research stack did not become healthy in ${READY_WAIT_MS} ms: run docker compose logs in ${SCRIPTS_DIR}`,
    );
}
