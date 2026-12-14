import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { checkDeck } from "./check.ts";
import { findChrome, measureDeck, openPage } from "./measure.ts";
import { render } from "./new.ts";

const scripts = dirname(fileURLToPath(import.meta.url));
const references = join(scripts, "..", "references");

function documented(): string[] {
  return readdirSync(references)
    .filter((name) => name.endsWith(".md"))
    .map((name) => readFileSync(join(references, name), "utf8"))
    .flatMap((markdown) => [...markdown.matchAll(/```html\n([\s\S]*?)```/g)])
    .map((block) => block[1])
    .flatMap((block) => block.match(/<section\b[\s\S]*?<\/section>/g) ?? []);
}

function sections(): string[] {
  const slides = documented();
  return [slides[0], wideCase, illustrationCase, ...slides.slice(1)];
}

const wideLine = "x".repeat(78);
const wideCase =
  '<section data-slug="wide-case"><h2>Широкий кейс подгоняется кеглем при переходе к слайду</h2><pre class="s1">' +
  [wideLine, wideLine, wideLine].join("\n") +
  '</pre><p class="answer s2">вывод</p></section>';

const illustrationCase =
  '<section data-slug="illustration-case"><h2>Иллюстрация стоит в столбце чтения</h2>' +
  '<figure class="s1"><img src="illustration-case/shot.png" alt="снимок панели с шагами">' +
  "<figcaption>панель и шаги слайда</figcaption></figure>" +
  '<p class="answer s2">вывод</p></section>';

const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

function materialize(dir: string, html: string): void {
  for (const match of html.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)) {
    const target = join(dir, match[1]);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, pixel);
  }
}

function deckIn(dir: string, name = "examples.html"): string {
  const deck = join(dir, name);
  const slides = sections().join("\n");
  materialize(dir, slides);
  writeFileSync(
    deck,
    render(deck).replace("<!-- SLIDES -->", () => "<!-- SLIDES -->\n" + slides),
  );
  return deck;
}

test("documented slide examples pass check", () => {
  const dir = mkdtempSync(join(tmpdir(), "decks-examples-"));
  try {
    assert.deepEqual(checkDeck(deckIn(dir)), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("documented slide examples pass measure", async (context: TestContext) => {
  let chrome: string;
  try {
    chrome = findChrome();
  } catch {
    context.skip("Chrome not found");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "decks-examples-"));
  try {
    assert.deepEqual(await measureDeck(deckIn(dir), chrome), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deck.ts build and check work from the command line", () => {
  const dir = mkdtempSync(join(tmpdir(), "decks-cli-"));
  try {
    const deck = join(dir, "cli.html");
    const build = spawnSync(
      process.execPath,
      [join(scripts, "deck.ts"), "build", deck],
      {
        encoding: "utf8",
      },
    );
    assert.equal(build.status, 0, build.stderr);
    const again = spawnSync(
      process.execPath,
      [join(scripts, "deck.ts"), "build", deck],
      {
        encoding: "utf8",
      },
    );
    assert.notEqual(again.status, 0);
    deckIn(dir, "cli.html");
    const check = spawnSync(
      process.execPath,
      [join(scripts, "deck.ts"), "check", deck],
      {
        encoding: "utf8",
      },
    );
    assert.equal(check.stdout, "ok\n");
    assert.equal(check.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dead Chrome rejects calls and the profile is cleaned", async (context) => {
  let chrome: string;
  try {
    chrome = findChrome();
  } catch {
    context.skip("Chrome not found");
    return;
  }
  const session = await openPage(chrome);
  const pending = session.page.send("Runtime.evaluate", {
    expression: "new Promise(function () {})",
    awaitPromise: true,
    returnByValue: true,
  });
  session.chrome.kill("SIGKILL");
  await assert.rejects(pending, /DevTools connection/);
  await assert.rejects(
    session.page.send("Runtime.evaluate", { expression: "1" }),
    /DevTools connection/,
  );
  await session.close();
  assert.equal(existsSync(session.profile), false);
});
