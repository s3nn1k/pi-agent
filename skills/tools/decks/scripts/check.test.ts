import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDeck } from "./check.ts";

const walls =
  '<template id="walls"><pre class="wall" data-wall="go-index"></pre></template>';

function check(body: string, withWalls = true): string[] {
  const dir = mkdtempSync(join(tmpdir(), "decks-check-"));
  try {
    const file = join(dir, "deck.html");
    writeFileSync(
      file,
      "<!doctype html>" +
        "<style>:root{--text:#d4d4d4}</style>" +
        body +
        (withWalls ? walls : ""),
    );
    return checkDeck(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const slide = (slug: string, inner: string): string =>
  `<section data-slug="${slug}"><h2>Заголовок</h2>${inner}</section>`;

test("native blocks pass", () => {
  assert.deepEqual(
    check(
      slide(
        "release",
        '<ul class="chain"><li class="s1"><b>этап 1</b>двухзапись<span class="out">откат</span></li></ul>' +
          '<table class="s2"><tr><th>риск</th></tr><tr><td>дроп ref</td></tr></table>' +
          '<pre class="s3">Given: журнал\nWhen: createPostings</pre><p class="answer s4">вывод</p>',
      ),
    ),
    [],
  );
});

test("unknown class and tag outside the catalog are reported", () => {
  const problems = check(
    slide("cost", '<p class="num s1">9,3 ч</p><div class="note">подпись</div>'),
  ).join("\n");
  assert.match(problems, /cost: unknown class num/);
  assert.match(problems, /cost: tag outside the catalog <div>/);
});

test("runtime-owned attributes and attributes on h2 are reported", () => {
  const problems = check(
    '<section data-slug="a" data-wall="go-index"><h2>Заголовок</h2></section>' +
      '<section data-slug="b"><h2 class="q">Заголовок</h2></section>' +
      '<section data-slug="c"><p class="s1">текст</p></section>',
  ).join("\n");
  assert.match(
    problems,
    /a: only data-slug is written on a section, data-wall/,
  );
  assert.match(problems, /b: h2 takes no attributes/);
  assert.match(problems, /c: h2 is missing/);
});

test("step class on an inline element is reported", () => {
  assert.match(
    check(slide("plan", '<p><span class="s1">план</span> готов</p>')).join(
      "\n",
    ),
    /plan: step class s1 on <span>/,
  );
});

test("pipe table in a paragraph is reported, a single pipe passes", () => {
  assert.match(
    check(
      slide(
        "variants",
        '<p class="s1">таблица: вариант | посылка | цена - ждать | без кода</p>',
      ),
    ).join("\n"),
    /variants: pipe table in text/,
  );
  assert.deepEqual(
    check(slide("cli", '<ul class="s1"><li>curl -s localhost | jq</li></ul>')),
    [],
  );
});

test("tags inside pre and a wide pre are reported", () => {
  const problems = check(
    slide(
      "tests",
      '<pre class="s1">+--<span class="hl">касс</span>--+</pre><pre class="s2">' +
        "x".repeat(81) +
        "</pre>",
    ),
  ).join("\n");
  assert.match(problems, /tests: tags inside pre/);
  assert.match(problems, /tests: pre wider than 80ch: 81/);
});

test("answer before the last step is reported", () => {
  assert.match(
    check(
      slide(
        "cause",
        '<p class="s1">факт</p><p class="answer s2">вывод</p><p class="note s3">подпись</p>',
      ),
    ).join("\n"),
    /cause: answer must be the last step/,
  );
});

test("dimming classes are no longer written by the agent", () => {
  assert.match(
    check(
      slide(
        "dim",
        '<p class="s1">факт</p><p class="k1">текст</p><p class="answer s2">вывод</p>',
      ),
    ).join("\n"),
    /dim: unknown class k1/,
  );
});

test("a column per step passes", () => {
  assert.deepEqual(
    check(
      slide(
        "gap",
        '<table><tr><th>as-is</th><th>to-be</th></tr><tr><td class="s1">было</td><td class="s2">стало</td></tr></table>',
      ),
    ),
    [],
  );
});

test("size limits are reported", () => {
  const cell = Array(9).fill("слово").join(" ");
  const rows = Array(6).fill("<tr><td>слово</td></tr>").join("");
  const problems = check(
    '<section data-slug="dense"><h2>' +
      "а".repeat(71) +
      "</h2><p>слово</p><table><tr><td>" +
      cell +
      "</td></tr>" +
      rows +
      '</table><p class="s7">x</p></section>',
  ).join("\n");
  assert.match(problems, /dense: h2 longer than 70/);
  assert.match(problems, /dense: table has more than 6 rows/);
  assert.match(problems, /dense: cell longer than 8 words/);
  assert.match(problems, /dense: step class s7 exceeds 6/);
});

test("wall markup written by the agent is reported", () => {
  const problems = check(
    slide(
      "hand",
      '<p class="wallbox s1">x</p><p><span data-wall="go-index">y</span></p>',
    ),
  ).join("\n");
  assert.match(problems, /hand: unknown class wallbox/);
  assert.match(
    check(slide("big", '<table class="big"><tr><td>a</td></tr></table>')).join(
      "\n",
    ),
    /big: big only on ul, ol, p/,
  );
  assert.match(problems, /hand: wall is placed by runtime, data-wall/);
});

test("a deck without doctype is reported", () => {
  const dir = mkdtempSync(join(tmpdir(), "decks-check-"));
  try {
    const file = join(dir, "deck.html");
    writeFileSync(
      file,
      "<style>:root{--text:#d4d4d4}</style>" +
        slide("solo", '<p class="s1">текст</p>') +
        walls,
    );
    assert.match(
      checkDeck(file).join("\n"),
      /deck is not in standards mode: recreate it with deck.ts build/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing walls are reported", () => {
  assert.match(
    check(slide("solo", '<p class="s1">текст</p>'), false).join("\n"),
    /walls are missing/,
  );
});
