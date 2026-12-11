import assert from "node:assert/strict";
import test from "node:test";
import {
  ENGINE_POOL,
  ENGINE_STABLE,
  engineQuery,
  pickEngines,
  searchResults,
  type FetchLike,
} from "./searxng.ts";

const jsonResponse = (body: unknown) =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const errorResponse = (status: number, body: string) =>
  ({ ok: false, status, text: async () => body }) as unknown as Response;

const recorder = (responses: Response[]) => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchStub: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const response =
      responses[Math.min(calls.length - 1, responses.length - 1)];
    if (!response) throw new Error("no response queued");
    return response;
  };
  return { calls, fetchStub };
};

const hit = (url: string, engine = "bing", content = "") => ({
  title: `t ${url}`,
  url,
  content,
  engine,
});

test("pickEngines: выборка укладывается в пул и не содержит дублей", () => {
  for (let round = 0; round < 20; round++) {
    const sample = pickEngines(ENGINE_POOL, 3);
    assert.equal(sample.length, 3);
    assert.equal(new Set(sample).size, 3);
    for (const name of sample) assert.ok(ENGINE_POOL.includes(name), name);
  }
});

test("pickEngines: count больше пула -> весь пул без дублей", () => {
  assert.deepEqual(pickEngines(["a", "b"], 5).sort(), ["a", "b"]);

  const all = pickEngines(ENGINE_POOL, ENGINE_POOL.length + 10);
  assert.equal(all.length, ENGINE_POOL.length);
  assert.deepEqual(all.sort(), [...ENGINE_POOL].sort());
});

test("engineQuery: заданный --engines побеждает пул", () => {
  assert.equal(engineQuery({ engines: "yep" }, ["a", "b"], 1, "stable"), "yep");
});

test("engineQuery: пустой пул -> стабильный набор", () => {
  assert.equal(
    engineQuery({}, [], 3, "bing,qwant,mojeek"),
    "bing,qwant,mojeek",
  );
});

test("engineQuery: выборка из пула длиной в subset", () => {
  const query = engineQuery({}, ["a", "b", "c", "d"], 2, "stable");
  const engines = query.split(",");
  assert.equal(engines.length, 2);
  assert.equal(new Set(engines).size, 2);
  for (const name of engines) assert.ok(["a", "b", "c", "d"].includes(name));
});

test("searchResults: выборка по умолчанию из 3 движков пула", async () => {
  const { calls, fetchStub } = recorder([
    jsonResponse({ results: [hit("https://example.com/a")] }),
  ]);
  await searchResults("q", {}, fetchStub);

  assert.equal(calls.length, 1);
  const engines = calls[0].url.searchParams.get("engines")!.split(",");
  assert.equal(engines.length, 3);
  assert.equal(new Set(engines).size, 3);
  for (const name of engines) assert.ok(ENGINE_POOL.includes(name), name);
});

test("searchResults: таймаут-сигнал запроса выставлен", async () => {
  const { calls, fetchStub } = recorder([
    jsonResponse({ results: [hit("https://example.com/a")] }),
  ]);
  await searchResults("q", {}, fetchStub);

  assert.equal(typeof calls[0].init.signal?.aborted, "boolean");
});

test("searchResults: пустые параметры не отправляются", async () => {
  const { calls, fetchStub } = recorder([
    jsonResponse({ results: [hit("https://example.com/a")] }),
  ]);
  await searchResults("q", {}, fetchStub);

  const url = calls[0].url;
  assert.equal(url.searchParams.get("q"), "q");
  assert.equal(url.searchParams.get("format"), "json");
  assert.equal(url.searchParams.has("language"), false);
  assert.equal(url.searchParams.has("time_range"), false);
});

test("searchResults: language, time_range и engines попадают в запрос", async () => {
  const { calls, fetchStub } = recorder([
    jsonResponse({ results: [hit("https://example.com/a")] }),
  ]);
  await searchResults(
    "node ts",
    { lang: "ru", time: "week", engines: "bing,qwant" },
    fetchStub,
  );

  const url = calls[0].url;
  assert.equal(url.searchParams.get("q"), "node ts");
  assert.equal(url.searchParams.get("language"), "ru");
  assert.equal(url.searchParams.get("time_range"), "week");
  assert.equal(url.searchParams.get("engines"), "bing,qwant");
});

test("searchResults: 0 результатов без --engines -> повтор со стабильным набором", async () => {
  const { calls, fetchStub } = recorder([
    jsonResponse({ results: [] }),
    jsonResponse({ results: [hit("https://example.com/a")] }),
  ]);
  const results = await searchResults("q", {}, fetchStub);

  assert.equal(calls.length, 2);
  assert.equal(calls[1].url.searchParams.get("engines"), ENGINE_STABLE);
  assert.equal(calls[1].url.searchParams.get("q"), "q");
  assert.equal(results.length, 1);
});

test("searchResults: заданный --engines отменяет повтор", async () => {
  const { calls, fetchStub } = recorder([jsonResponse({ results: [] })]);
  const results = await searchResults("q", { engines: "yep" }, fetchStub);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get("engines"), "yep");
  assert.deepEqual(results, []);
});

test("searchResults: соцсети отброшены, --max срезает, поля замаплены", async () => {
  const { fetchStub } = recorder([
    jsonResponse({
      results: [
        hit("https://instagram.com/p/1", "bing", "ig"),
        hit("https://example.com/1", "bing", " b1 "),
        hit("https://twitter.com/x/status/1", "qwant", "tw"),
        hit("https://example.com/2", "qwant", ""),
        hit("https://example.com/3", "brave", "e"),
      ],
    }),
  ]);
  const results = await searchResults(
    "q",
    { max: 2, engines: "bing" },
    fetchStub,
  );

  assert.deepEqual(results, [
    {
      title: "t https://example.com/1",
      url: "https://example.com/1",
      snippet: "b1",
      engine: "bing",
    },
    {
      title: "t https://example.com/2",
      url: "https://example.com/2",
      snippet: "",
      engine: "qwant",
    },
  ]);
});

test("searchResults: без --max срез по умолчанию 10", async () => {
  const results12 = Array.from({ length: 12 }, (_, i) =>
    hit(`https://example.com/${i}`),
  );
  const { fetchStub } = recorder([jsonResponse({ results: results12 })]);
  const results = await searchResults("q", { engines: "bing" }, fetchStub);

  assert.equal(results.length, 10);
  assert.deepEqual(
    results.map((r) => r.url),
    results12.slice(0, 10).map((r) => r.url),
  );
});

test("searchResults: non-ok -> ошибка со статусом и хвостом тела", async () => {
  const body = "x".repeat(300);
  const { calls, fetchStub } = recorder([errorResponse(503, body)]);

  await assert.rejects(searchResults("q", {}, fetchStub), {
    message: `SearXNG 503: ${body.slice(0, 200)}`,
  });
  assert.equal(calls.length, 1);
});
