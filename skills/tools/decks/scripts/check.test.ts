import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDeck } from "./check.ts";

const walls =
  '<template id="walls"><pre class="wall" data-wall="go-index"></pre></template>';
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

function check(body: string, files: string[] = [], withWalls = true): string[] {
  const dir = mkdtempSync(join(tmpdir(), "decks-check-"));
  try {
    for (const file of files) {
      const target = join(dir, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, pixel);
    }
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
    check(slide("solo", '<p class="s1">текст</p>'), [], false).join("\n"),
    /walls are missing/,
  );
});

test("an illustration passes", () => {
  assert.deepEqual(
    check(
      slide(
        "panel",
        '<figure class="s1"><img src="panel/shot.png" alt="панель с шагами"><figcaption>панель и шаги слайда</figcaption></figure>' +
          '<p class="answer s2">вывод</p>',
      ),
      ["panel/shot.png"],
    ),
    [],
  );
});

test("a figure without alt or with an empty alt is reported", () => {
  const problems = check(
    '<section data-slug="panel"><h2>Заголовок</h2>' +
      '<figure class="s1"><img src="panel/shot.png"><figcaption>панель</figcaption></figure></section>' +
      '<section data-slug="empty"><h2>Заголовок</h2>' +
      '<figure class="s1"><img src="panel/shot.png" alt=" "><figcaption>панель</figcaption></figure></section>',
    ["panel/shot.png"],
  ).join("\n");
  assert.match(problems, /panel: figure img has no alt/);
  assert.match(problems, /empty: figure img has empty alt/);
});

test("a figure without a caption or with a long caption is reported", () => {
  const caption = Array(9).fill("слово").join(" ");
  const problems = check(
    '<section data-slug="panel"><h2>Заголовок</h2>' +
      '<figure class="s1"><img src="panel/shot.png" alt="панель"></figure></section>' +
      '<section data-slug="long"><h2>Заголовок</h2>' +
      '<figure class="s1"><img src="panel/shot.png" alt="панель"><figcaption>' +
      caption +
      "</figcaption></figure></section>",
    ["panel/shot.png"],
  ).join("\n");
  assert.match(problems, /panel: figure has no figcaption/);
  assert.match(problems, /long: figcaption longer than 8 words: 9/);
});

test("two figures on a slide are reported", () => {
  assert.match(
    check(
      slide(
        "panel",
        '<figure class="s1"><img src="panel/shot.png" alt="панель"><figcaption>панель</figcaption></figure>' +
          '<figure class="s2"><img src="panel/shot.png" alt="вторая"><figcaption>вторая</figcaption></figure>',
      ),
      ["panel/shot.png"],
    ).join("\n"),
    /panel: more than 1 figure per slide: 2/,
  );
});

test("a figure nested into another figure is reported", () => {
  const problems = check(
    slide(
      "panel",
      '<figure class="s1"><img src="panel/shot.png" alt="панель"><figcaption>внешняя</figcaption>' +
        '<figure class="s2"><img src="panel/shot.png" alt="внутренняя"><figcaption>внутренняя</figcaption></figure></figure>',
    ),
    ["panel/shot.png"],
  ).join("\n");
  assert.match(problems, /panel: more than 1 figure per slide: 2/);
  assert.match(problems, /panel: figure inside figure/);
});

test("a second image inside one figure is reported", () => {
  assert.match(
    check(
      slide(
        "panel",
        '<figure class="s1"><img src="panel/shot.png" alt="панель"><img src="panel/gone.png"><figcaption>панель</figcaption></figure>',
      ),
      ["panel/shot.png"],
    ).join("\n"),
    /panel: figure has more than one img: 2/,
  );
});

test("a figure without img or with an img without src is reported", () => {
  const problems = check(
    '<section data-slug="noimg"><h2>Заголовок</h2>' +
      '<figure class="s1"><figcaption>панель</figcaption></figure></section>' +
      '<section data-slug="nosrc"><h2>Заголовок</h2>' +
      '<figure class="s1"><img alt="панель"><figcaption>панель</figcaption></figure></section>',
  ).join("\n");
  assert.match(problems, /noimg: figure has no img/);
  assert.match(problems, /nosrc: figure img has no src/);
});

test("a prefixed attribute is not read as src or alt", () => {
  const problems = check(
    '<section data-slug="nosrc"><h2>Заголовок</h2>' +
      '<figure class="s1"><img data-src="panel/shot.png" alt="панель"><figcaption>панель</figcaption></figure></section>' +
      '<section data-slug="noalt"><h2>Заголовок</h2>' +
      '<figure class="s1"><img src="panel/shot.png" data-alt="панель"><figcaption>панель</figcaption></figure></section>',
    ["panel/shot.png"],
  ).join("\n");
  assert.match(problems, /nosrc: figure img has no src/);
  assert.match(problems, /noalt: figure img has no alt/);
});

test("a missing, remote or absolute figure src is reported", () => {
  const image = (src: string): string =>
    '<figure class="s1"><img src="' +
    src +
    '" alt="панель"><figcaption>панель</figcaption></figure>';
  const problems = check(
    '<section data-slug="gone"><h2>Заголовок</h2>' +
      image("panel/none.png") +
      "</section>" +
      '<section data-slug="remote"><h2>Заголовок</h2>' +
      image("https://example.com/shot.png") +
      "</section>" +
      '<section data-slug="inline"><h2>Заголовок</h2>' +
      image("data:image/png;base64,AAAA") +
      "</section>" +
      '<section data-slug="absolute"><h2>Заголовок</h2>' +
      image("/tmp/shot.png") +
      "</section>",
    ["panel/shot.png"],
  ).join("\n");
  assert.match(problems, /gone: figure src is missing: panel\/none.png/);
  assert.match(problems, /remote: figure src is a link/);
  assert.match(problems, /inline: figure src is inline data/);
  assert.match(problems, /absolute: figure src is absolute/);
});

test("a step class on the image or the caption is reported", () => {
  assert.match(
    check(
      slide(
        "panel",
        '<figure class="s1"><img class="s2" src="panel/shot.png" alt="панель"><figcaption>панель</figcaption></figure>',
      ),
      ["panel/shot.png"],
    ).join("\n"),
    /panel: step class s2 on <img>/,
  );
  assert.match(
    check(
      slide(
        "panel",
        '<figure class="s1"><img src="panel/shot.png" alt="панель"><figcaption class="s2">панель</figcaption></figure>',
      ),
      ["panel/shot.png"],
    ).join("\n"),
    /panel: step class s2 on <figcaption>/,
  );
});
