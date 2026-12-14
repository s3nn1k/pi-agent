import assert from "node:assert/strict";
import test from "node:test";
import {
  CAMOFOX_URL,
  camofoxAuthorized,
  type HttpFetch,
} from "./engines/camofox.ts";
import { SEARXNG_URL } from "./engines/searxng.ts";
import { health } from "./health.ts";

const SEARXNG_HEALTH = `${SEARXNG_URL}/healthz`;
const CAMOFOX_HEALTH = `${CAMOFOX_URL}/health`;

const recorder = (respond: (url: string) => Response) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const doFetch: HttpFetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    return respond(url);
  };
  return { calls, doFetch };
};

const failing = (): Response => {
  throw new Error("connect ECONNREFUSED 127.0.0.1");
};

test("health: оба сервиса 200 -> ok и пинг по своим адресам", async () => {
  const { calls, doFetch } = recorder(() => Response.json({ ok: true }));

  const result = await health(doFetch);

  assert.deepEqual(result, {
    searxng: "ok",
    camofox: "ok",
    camofox_auth: camofoxAuthorized,
  });
  assert.deepEqual(
    calls.map((call) => call.url),
    [SEARXNG_HEALTH, CAMOFOX_HEALTH],
  );
  for (const call of calls)
    assert.equal(typeof call.init.signal?.aborted, "boolean");
});

test("health: проба searxng - liveness /healthz без параметров поиска", async () => {
  const { calls, doFetch } = recorder(() => Response.json({ ok: true }));

  await health(doFetch);

  const probe = new URL(calls[0].url);
  assert.equal(probe.pathname, "/healthz");
  assert.equal(probe.search, "");
});

test("health: не-2xx -> http-<status> по каждому сервису", async () => {
  const { doFetch } = recorder((url) =>
    url === SEARXNG_HEALTH
      ? new Response("busy", { status: 503 })
      : new Response("forbidden", { status: 401 }),
  );

  const result = await health(doFetch);

  assert.equal(result.searxng, "http-503");
  assert.equal(result.camofox, "http-401");
});

test("health: отказ одного сервиса -> down: и второй всё равно пингуется", async () => {
  const { calls, doFetch } = recorder((url) => {
    if (url === SEARXNG_HEALTH) failing();
    return Response.json({ ok: true });
  });

  const result = await health(doFetch);

  assert.ok(result.searxng.startsWith("down: "));
  assert.match(result.searxng, /ECONNREFUSED/);
  assert.equal(result.camofox, "ok");
  assert.equal(calls.length, 2);
});

test("health: оба сервиса недоступны -> объект статусов, а не исключение", async () => {
  const { doFetch } = recorder(failing);

  const result = await health(doFetch);

  assert.ok(result.searxng.startsWith("down: "));
  assert.ok(result.camofox.startsWith("down: "));
  assert.equal(typeof result.camofox_auth, "boolean");
});

test("health: camofox_auth - признак ключа, а не константа", async () => {
  const { doFetch } = recorder(() => Response.json({ ok: true }));

  const result = await health(doFetch);

  assert.equal(result.camofox_auth, Boolean(process.env.CAMOFOX_API_KEY));
  assert.equal(result.camofox_auth, camofoxAuthorized);
});
