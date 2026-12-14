import assert from "node:assert/strict";
import test from "node:test";
import type {
  FetchResult,
  Opts,
  ResearchResult,
  SearchResult,
} from "./lib/common.ts";
import { research, type ResearchDeps } from "./research.ts";

const QUERY = "camofox browser automation";

const hits = (count: number, snippet = ""): SearchResult[] =>
  Array.from({ length: count }, (_, index) => ({
    title: `source-${index + 1}`,
    url: `https://example.com/${index + 1}`,
    snippet,
    engine: "bing",
  }));

const page = (url: string, text: string): FetchResult => ({
  url,
  title: `page ${url}`,
  text,
  chars: text.length,
  browser: "camofox",
  format: "readability",
  engine: "camofox",
});

const recorder = (
  options: {
    results?: SearchResult[];
    page?: (url: string, opts: Opts) => FetchResult;
  } = {},
) => {
  const searches: { query: string; opts: Opts }[] = [];
  const fetches: { url: string; opts: Opts }[] = [];
  const deps: ResearchDeps = {
    search: async (query, opts) => {
      searches.push({ query, opts });
      return options.results ?? hits(4);
    },
    fetch: async (url, opts) => {
      fetches.push({ url, opts });
      if (options.page) return options.page(url, opts);
      return page(url, `body of ${url}`);
    },
  };
  return { searches, fetches, deps };
};

const browsed = (result: ResearchResult): boolean =>
  "browsed" in result && result.browsed;

const sufficientSnippet = (length: number): string =>
  `camofox browser automation ${"x".repeat(length)}`;

test("research: сниппеты самодостаточны -> дайджест без браузера", async () => {
  const { fetches, deps } = recorder({
    results: hits(4, sufficientSnippet(600)),
  });

  const result = await research(QUERY, {}, deps);

  assert.equal(browsed(result), false);
  assert.equal(fetches.length, 0);
  assert.match(result.digest, /top search snippets/);
  assert.match(result.digest, /camofox browser automation x+/);
});

test("research: сниппеты ниже порога -> браузер обходит ровно --sources", async () => {
  const { searches, fetches, deps } = recorder({
    results: hits(6, "короткий сниппет"),
  });

  const result = await research(
    QUERY,
    { sources: 2, "budget-chars": 8000 },
    deps,
  );

  assert.equal(browsed(result), true);
  assert.equal(searches.length, 1);
  assert.equal(searches[0].opts.max, 4);
  assert.deepEqual(
    fetches.map((call) => call.url),
    ["https://example.com/1", "https://example.com/2"],
  );
  for (const call of fetches) {
    assert.equal(call.opts.format, "readability");
    assert.equal(call.opts["max-chars"], 4000);
  }
  assert.equal(result.sources.length, 2);
  assert.match(result.digest, /body of https:\/\/example\.com\/1/);
});

test("research: дефолты - 3 источника и 12000 бюджета, по 4000 на источник", async () => {
  const { searches, fetches, deps } = recorder({
    results: hits(5, "короткий сниппет"),
  });

  const result = await research(QUERY, {}, deps);

  assert.equal(browsed(result), true);
  assert.equal(searches[0].opts.max, 6);
  assert.equal(fetches.length, 3);
  for (const call of fetches) assert.equal(call.opts["max-chars"], 4000);
  assert.equal(result.sources.length, 3);
});

test("research: 600 символов сниппетов - ещё браузер, 601 - уже нет", async () => {
  const boundary = (snippet: string) =>
    recorder({
      results: [
        { title: "a", url: "https://example.com/a", snippet, engine: "bing" },
      ],
    });

  const atThreshold = boundary(`camofox browser automation ${"x".repeat(573)}`);
  const below = await research(QUERY, {}, atThreshold.deps);
  assert.equal(browsed(below), true);
  assert.equal(atThreshold.fetches.length, 1);

  const aboveThreshold = boundary(
    `camofox browser automation ${"x".repeat(574)}`,
  );
  const above = await research(QUERY, {}, aboveThreshold.deps);
  assert.equal(browsed(above), false);
  assert.equal(aboveThreshold.fetches.length, 0);
});

test("research: ошибка источника -> {error} в источнике, дайджест живёт", async () => {
  const { fetches, deps } = recorder({
    page: (url) => {
      if (url.endsWith("/2")) throw new Error("tab crashed");
      return page(url, `text of ${url}`);
    },
  });

  const result = await research(QUERY, { sources: 2 }, deps);

  assert.ok("browsed" in result);
  assert.equal(result.browsed, true);
  assert.equal(fetches.length, 2);
  assert.deepEqual(result.sources[1].fetched, { error: "tab crashed" });
  assert.equal(
    result.sources[0].fetched?.text,
    "text of https://example.com/1",
  );
  assert.match(result.digest, /could not fetch: tab crashed/);
  assert.match(result.digest, /text of https:\/\/example\.com\/1/);
});

test("research: --no-browse не ходит в браузер при любых сниппетах", async () => {
  const { fetches, deps } = recorder({
    results: hits(3, "короткий сниппет"),
  });

  const result = await research(QUERY, { "no-browse": true }, deps);

  assert.equal(browsed(result), false);
  assert.equal(fetches.length, 0);
  assert.match(result.digest, /not browsed/);
});

test("research: пустая выдача -> No results. без браузера", async () => {
  const { fetches, deps } = recorder({ results: [] });

  const result = await research(QUERY, {}, deps);

  assert.equal(result.digest, "No results.");
  assert.deepEqual(result.sources, []);
  assert.equal(fetches.length, 0);
});
