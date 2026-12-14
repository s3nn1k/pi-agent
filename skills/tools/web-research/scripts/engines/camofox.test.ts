import assert from "node:assert/strict";
import test from "node:test";
import {
  assertAllowedNavigation,
  doFetch,
  HTTP_TIMEOUT_MS,
  type HttpFetch,
} from "./camofox.ts";

type Call = {
  url: string;
  method: string;
  body: any;
  signal: AbortSignal | null;
};

type Route = (call: Call) => Response;

const PUBLIC_URL = "https://93.184.216.34/article";
const FAST = { wait: 0 };
const CAMOFOX_URL = process.env.CAMOFOX_URL || "http://localhost:9377";
const USER_ID = process.env.CAMOFOX_USER_ID || "web-bot";
const DELETE_URL = `${CAMOFOX_URL}/tabs/tab-1?userId=${USER_ID}`;

const camofox = (
  routes: Record<string, Route> = {},
  location: () => string = () => PUBLIC_URL,
) => {
  const calls: Call[] = [];
  const locations: string[] = [];
  const fetchStub: HttpFetch = async (input, init) => {
    const url = new URL(String(input));
    const method = String(init.method ?? "GET");
    const body =
      typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (
      method === "POST" &&
      url.pathname.endsWith("/evaluate") &&
      body?.expression === "location.href"
    ) {
      const actual = location();
      locations.push(actual);
      return Response.json({ result: actual });
    }
    const call: Call = {
      url: url.origin + url.pathname + url.search,
      method,
      body,
      signal: init.signal ?? null,
    };
    calls.push(call);
    const route = routes[`${method} ${url.pathname}`];
    if (route) return route(call);
    if (method === "POST" && url.pathname === "/tabs")
      return Response.json({ tabId: "tab-1" });
    if (method === "DELETE") return Response.json({ ok: true });
    throw new Error(`unrouted ${method} ${url.pathname}`);
  };
  return { calls, locations, fetchStub };
};

const readabilityRoute =
  (title: string, text: string): Route =>
  (call) => {
    assert.match(
      String(call.body.expression),
      /new Readability\(document\.cloneNode\(true\)\)\.parse\(\)/,
    );
    return Response.json({ result: JSON.stringify({ title, text }) });
  };

const deleteCalls = (calls: Call[]) =>
  calls.filter((call) => call.method === "DELETE");

const captureStderr = () => {
  const lines: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return {
    lines,
    restore: () => {
      process.stderr.write = original;
    },
  };
};

const pauser = () => {
  const pauses: number[] = [];
  const pause = async (ms: number) => {
    pauses.push(ms);
  };
  return { pause, pauses };
};

test("doFetch: SSRF-гейт блокирует локальные, приватные и не-HTTP адреса", async () => {
  const blocked = [
    "http://localhost/admin",
    "http://127.0.0.1:9377/tabs",
    "file:///etc/passwd",
    "http://10.1.2.3/internal",
    "http://192.168.0.10/router",
    "http://172.16.5.4/metadata",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/loopback",
    "http://[fd00::1]/unique-local",
    "http://[fe80::1]/link-local",
    "http://metadata.google.internal/computeMetadata",
  ];
  for (const url of blocked) {
    const { calls, fetchStub } = camofox();
    await assert.rejects(
      doFetch(url, FAST, fetchStub),
      /^Error: URL blocked: /,
    );
    assert.deepEqual(calls, [], url);
  }
});

test("doFetch: невалидный URL и пустой аргумент - ошибки без запросов", async () => {
  const { calls, fetchStub } = camofox();
  await assert.rejects(doFetch("not a url", FAST, fetchStub), {
    message: "URL blocked: Invalid URL format",
  });
  await assert.rejects(doFetch(undefined, FAST, fetchStub), {
    message: "url required",
  });
  assert.deepEqual(calls, []);
});

test("doFetch: публичный адрес проходит гейт, таб открывается POST /tabs", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": readabilityRoute("Заголовок", "текст"),
  });
  const result = await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(calls[0].url, `${CAMOFOX_URL}/tabs`);
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].body, {
    userId: USER_ID,
    sessionKey: "default",
    url: PUBLIC_URL,
  });
  assert.equal(result.url, PUBLIC_URL);
});

test("doFetch: http-таймаут 60 с на каждый запрос к camofox", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body"),
  });
  await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(HTTP_TIMEOUT_MS, 60000);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.ok(call.signal instanceof AbortSignal);
    assert.equal(call.signal?.aborted, false);
  }
});

test("doFetch: readability по умолчанию - Readability в evaluate, поля в результате", async () => {
  const body = "текст статьи";
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": readabilityRoute("Заголовок", body),
  });
  const result = await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(result.title, "Заголовок");
  assert.equal(result.text, body);
  assert.equal(result.chars, body.length);
  assert.equal(result.browser, "camofox");
  assert.equal(result.format, "readability");
  assert.equal(result.engine, "camofox");
  assert.equal(calls.length, 3);
});

test("doFetch: пустой readability -> fallback на document.body.innerText", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) => {
      const expression = String(call.body.expression);
      if (expression.includes("new Readability("))
        return Response.json({
          result: JSON.stringify({ title: "Заголовок", text: "" }),
        });
      assert.match(expression, /document\.body\?\.innerText/);
      return Response.json({ result: "plain inner text" });
    },
  });
  const result = await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(result.title, "Заголовок");
  assert.equal(result.text, "plain inner text");
  assert.equal(result.format, "readability");
  assert.equal(
    calls.filter((call) => call.url.endsWith("/evaluate")).length,
    2,
  );
});

test("doFetch: --format text - innerText без Readability", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) => {
      assert.match(String(call.body.expression), /document\.body\?\.innerText/);
      return Response.json({ result: "text body" });
    },
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, format: "text" },
    fetchStub,
  );

  assert.equal(result.text, "text body");
  assert.equal(result.format, "text");
  assert.equal(
    calls.filter((call) => call.url.endsWith("/evaluate")).length,
    1,
  );
});

test("doFetch: --format html - outerHTML", async () => {
  const { fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) => {
      assert.match(
        String(call.body.expression),
        /document\.documentElement\.outerHTML/,
      );
      return Response.json({ result: "<html><body>hi</body></html>" });
    },
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, format: "html" },
    fetchStub,
  );

  assert.equal(result.text, "<html><body>hi</body></html>");
  assert.equal(result.format, "html");
});

test("doFetch: --format snapshot - GET snapshot с userId", async () => {
  const { calls, fetchStub } = camofox({
    "GET /tabs/tab-1/snapshot": (call) => {
      assert.equal(
        call.url,
        `${CAMOFOX_URL}/tabs/tab-1/snapshot?userId=${USER_ID}`,
      );
      assert.equal(call.method, "GET");
      return Response.json({ snapshot: "- link ref=e1", title: "Snap" });
    },
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, format: "snapshot" },
    fetchStub,
  );

  assert.equal(result.text, "- link ref=e1");
  assert.equal(result.title, "Snap");
  assert.equal(result.format, "snapshot");
  assert.equal(calls.length, 3);
});

test("doFetch: --selector - querySelectorAll, склейка текста и счётчик узлов", async () => {
  const { fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) => {
      assert.match(
        String(call.body.expression),
        /document\.querySelectorAll\("main > p"\)/,
      );
      return Response.json({
        result: JSON.stringify({ count: 2, text: "first\n\nsecond" }),
      });
    },
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, selector: "main > p" },
    fetchStub,
  );

  assert.equal(result.text, "first\n\nsecond");
  assert.equal(result.format, "selector");
  assert.equal(result.selectorMatched, 2);
});

test("doFetch: --selector без совпадений - пустой текст и ноль узлов", async () => {
  const { fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () =>
      Response.json({ result: JSON.stringify({ count: 0, text: "" }) }),
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, selector: "#missing" },
    fetchStub,
  );

  assert.equal(result.text, "");
  assert.equal(result.selectorMatched, 0);
});

test("doFetch: --selector с неразбираемым result - ошибка с сырым ответом", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () =>
      Response.json({ result: "SyntaxError: bad selector" }),
  });
  await assert.rejects(
    doFetch(PUBLIC_URL, { ...FAST, selector: "#a" }, fetchStub),
    {
      message: "Camofox selector result is not JSON: SyntaxError: bad selector",
    },
  );
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: --selector без text в result - ошибка с разобранным payload", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () =>
      Response.json({ result: JSON.stringify({ count: 1 }) }),
  });
  await assert.rejects(
    doFetch(PUBLIC_URL, { ...FAST, selector: "#a" }, fetchStub),
    { message: 'Camofox selector result has no text: {"count":1}' },
  );
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: --schema - POST extract с распарсенной схемой", async () => {
  const { calls, fetchStub } = camofox({
    "GET /tabs/tab-1/snapshot": () => Response.json({ ok: true }),
    "POST /tabs/tab-1/extract": (call) => {
      assert.deepEqual(call.body, {
        userId: USER_ID,
        schema: { title: "string" },
      });
      return Response.json({ title: "Hello" });
    },
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, schema: '{"title":"string"}' },
    fetchStub,
  );

  assert.equal(result.text, JSON.stringify({ title: "Hello" }, null, 2));
  assert.equal(result.format, "schema");
  assert.equal(
    calls.some((call) => call.url.endsWith("/extract")),
    true,
  );
});

test("doFetch: битый --schema - ошибка с подсказкой до открытия таба", async () => {
  const { calls, fetchStub } = camofox();
  await assert.rejects(
    doFetch(PUBLIC_URL, { ...FAST, schema: "{title:}" }, fetchStub),
    /^Error: --schema must be JSON: /,
  );
  assert.deepEqual(calls, []);
});

test("doFetch: неизвестный --format - ошибка до открытия таба", async () => {
  const { calls, fetchStub } = camofox();
  await assert.rejects(doFetch(PUBLIC_URL, { format: "markdown" }, fetchStub), {
    message: '--format must be readability|text|html|snapshot (got "markdown")',
  });
  assert.deepEqual(calls, []);
});

test("doFetch: --scroll - POST scroll вниз после открытия таба", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/scroll": (call) => {
      assert.deepEqual(call.body, { userId: USER_ID, direction: "down" });
      return Response.json({ ok: true });
    },
    "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body"),
  });
  await doFetch(PUBLIC_URL, { ...FAST, scroll: true }, fetchStub);

  assert.deepEqual(
    calls.map((call) => `${call.method} ${new URL(call.url).pathname}`),
    [
      "POST /tabs",
      "POST /tabs/tab-1/scroll",
      "POST /tabs/tab-1/evaluate",
      "DELETE /tabs/tab-1",
    ],
  );
});

test("doFetch: --max-chars режет текст, chars считает полный", async () => {
  const full = "x".repeat(500);
  const { fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": readabilityRoute("t", full),
  });
  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, "max-chars": 100 },
    fetchStub,
  );

  assert.equal(result.chars, 500);
  assert.equal(result.text, `${"x".repeat(100)}\n\n[…truncated]`);
});

test("doFetch: успех закрывает таб DELETE в finally", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body"),
  });
  await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(deleteCalls(calls).length, 1);
  assert.equal(deleteCalls(calls)[0].url, DELETE_URL);
});

test("doFetch: ошибка evaluate - громкая ошибка и таб всё равно закрыт", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () => new Response("boom", { status: 500 }),
  });
  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message: "Camofox POST tabs/tab-1/evaluate -> 500: boom",
  });
  assert.equal(deleteCalls(calls).length, 1);
  assert.equal(deleteCalls(calls)[0].url, DELETE_URL);
});

test("doFetch: отказ создания таба - ошибка контракта, DELETE не нужен", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs": () => Response.json({}),
  });
  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message: "Camofox create-tab failed: {}",
  });
  assert.deepEqual(deleteCalls(calls), []);
});

test("doFetch: evaluate без строкового result - громкий сбой шага, таб закрыт", async () => {
  const payloads: [Record<string, unknown>, string][] = [
    [{ result: null }, '{"result":null}'],
    [{ error: "read failed" }, '{"error":"read failed"}'],
  ];
  for (const format of ["text", "html"]) {
    for (const [payload, rendered] of payloads) {
      const { calls, fetchStub } = camofox({
        "POST /tabs/tab-1/evaluate": () => Response.json(payload),
      });
      await assert.rejects(
        doFetch(PUBLIC_URL, { ...FAST, format }, fetchStub),
        {
          message: `Camofox ${format} evaluate returned unexpected payload: ${rendered}`,
        },
      );
      assert.equal(deleteCalls(calls).length, 1);
    }
  }
});

test("doFetch: readability без строкового result в ответе - сбой шага, таб закрыт", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () => Response.json({ result: null }),
  });
  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message:
      'Camofox readability evaluate returned unexpected payload: {"result":null}',
  });
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: readability-скрипт упал - ошибка с сырым ответом, таб закрыт", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () =>
      Response.json({ result: "ReferenceError: Readability is not defined" }),
  });
  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message:
      "Camofox readability result is not JSON: ReferenceError: Readability is not defined",
  });
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: Readability не извлёк статью - fallback на innerText", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) =>
      String(call.body.expression).includes("new Readability(")
        ? Response.json({
            result: JSON.stringify({ title: null, text: null, length: null }),
          })
        : Response.json({ result: "plain inner text" }),
  });
  const result = await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(result.format, "readability");
  assert.equal(result.text, "plain inner text");
  assert.equal(result.title, "");
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: сбой fallback-шага readability - ошибка шага readability-fallback", async () => {
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) => {
      const expression = String(call.body.expression);
      if (expression.includes("new Readability("))
        return Response.json({
          result: JSON.stringify({ title: "", text: "" }),
        });
      return Response.json({ result: null });
    },
  });
  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message:
      'Camofox readability-fallback evaluate returned unexpected payload: {"result":null}',
  });
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: без --max-chars текст режется по 20000, chars считает полный", async () => {
  const full = "y".repeat(25000);
  const { fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": readabilityRoute("t", full),
  });
  const result = await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(result.chars, 25000);
  assert.equal(result.text, `${"y".repeat(20000)}\n\n[…truncated]`);
});

test("doFetch: пауза шву - 800 мс по умолчанию, 0 при --wait 0", async () => {
  const byDefault = pauser();
  await doFetch(
    PUBLIC_URL,
    {},
    camofox({ "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body") })
      .fetchStub,
    byDefault.pause,
  );
  assert.deepEqual(byDefault.pauses, [800]);

  const explicitZero = pauser();
  await doFetch(
    PUBLIC_URL,
    FAST,
    camofox({ "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body") })
      .fetchStub,
    explicitZero.pause,
  );
  assert.deepEqual(explicitZero.pauses, [0]);
});

test("doFetch: пауза идёт после scroll и до evaluate", async () => {
  const events: string[] = [];
  const { fetchStub } = camofox(
    {
      "POST /tabs/tab-1/scroll": () => {
        events.push("scroll");
        return Response.json({ ok: true });
      },
      "POST /tabs/tab-1/evaluate": (call) => {
        events.push(
          String(call.body.expression).includes("new Readability(")
            ? "evaluate:readability"
            : "evaluate:other",
        );
        return Response.json({
          result: JSON.stringify({ title: "t", text: "b" }),
        });
      },
    },
    () => {
      events.push("location");
      return PUBLIC_URL;
    },
  );
  const pause = async (ms: number) => {
    events.push(`pause:${ms}`);
  };

  await doFetch(PUBLIC_URL, { scroll: true }, fetchStub, pause);

  assert.deepEqual(events, [
    "scroll",
    "location",
    "pause:800",
    "location",
    "evaluate:readability",
  ]);
});

test("doFetch: редирект на metadata-адрес - URL blocked, таб закрыт", async () => {
  const metadata = "http://169.254.169.254/latest/meta-data/";
  const { calls, locations, fetchStub } = camofox({}, () => metadata);

  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message: `URL blocked: redirected to ${metadata}: Blocked IP: 169.254.169.254`,
  });
  assert.deepEqual(locations, [metadata]);
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: редирект на публичный адрес - чтение продолжается", async () => {
  const moved = "https://93.184.216.34/moved";
  const { calls, locations, fetchStub } = camofox(
    { "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body") },
    () => moved,
  );
  const result = await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.equal(result.text, "body");
  assert.deepEqual(locations, [moved]);
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: редирект после --scroll - гейт по location.href повторяется", async () => {
  let step = 0;
  const internal = "http://10.0.0.5/internal";
  const { calls, locations, fetchStub } = camofox(
    {
      "POST /tabs/tab-1/scroll": () => Response.json({ ok: true }),
      "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body"),
    },
    () => (++step === 1 ? PUBLIC_URL : internal),
  );

  await assert.rejects(
    doFetch(PUBLIC_URL, { ...FAST, scroll: true }, fetchStub),
    {
      message: `URL blocked: redirected to ${internal}: Blocked IP: 10.0.0.5`,
    },
  );
  assert.deepEqual(locations, [PUBLIC_URL, internal]);
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: итоговый url из ответа POST /tabs проверяется до чтения", async () => {
  const internal = "http://127.0.0.1:8080/x";
  const { calls, locations, fetchStub } = camofox({
    "POST /tabs": () => Response.json({ tabId: "tab-1", url: internal }),
  });

  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message: `URL blocked: redirected to ${internal}: Blocked IP: 127.0.0.1`,
  });
  assert.deepEqual(locations, []);
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: тело больше 8 МБ - понятная ошибка вместо RangeError", async () => {
  const declared = 9 * 1024 * 1024;
  const { calls, fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": () =>
      new Response("huge", { headers: { "content-length": String(declared) } }),
  });

  await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
    message: `Camofox tabs/tab-1/evaluate: response body ${declared} bytes exceeds ${8 * 1024 * 1024}`,
  });
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: на время чтения таб закрывается и по SIGINT/SIGTERM", async () => {
  const intBefore = process.listenerCount("SIGINT");
  const termBefore = process.listenerCount("SIGTERM");
  let during: { int: number; term: number } | null = null;
  const { fetchStub } = camofox({
    "POST /tabs/tab-1/evaluate": (call) => {
      if (String(call.body.expression).includes("new Readability("))
        during = {
          int: process.listenerCount("SIGINT"),
          term: process.listenerCount("SIGTERM"),
        };
      return Response.json({
        result: JSON.stringify({ title: "t", text: "b" }),
      });
    },
  });

  await doFetch(PUBLIC_URL, FAST, fetchStub);

  assert.deepEqual(during, { int: intBefore + 1, term: termBefore + 1 });
  assert.equal(process.listenerCount("SIGINT"), intBefore);
  assert.equal(process.listenerCount("SIGTERM"), termBefore);
});

test("doFetch: провал DELETE не глотается - tab_leak в stderr", async () => {
  const stderr = captureStderr();
  try {
    const { fetchStub } = camofox({
      "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body"),
      "DELETE /tabs/tab-1": () => new Response("nope", { status: 500 }),
    });
    const result = await doFetch(PUBLIC_URL, FAST, fetchStub);
    assert.equal(result.text, "body");
  } finally {
    stderr.restore();
  }

  assert.deepEqual(
    stderr.lines.map((line) => JSON.parse(line)),
    [
      {
        tab_leak: "tab-1",
        error: `Camofox DELETE tabs/tab-1?userId=${USER_ID} -> 500: nope`,
      },
    ],
  );
});

test("doFetch: провал DELETE при ошибке чтения - primary-ошибка главная, tab_leak в stderr", async () => {
  const stderr = captureStderr();
  try {
    const { fetchStub } = camofox({
      "POST /tabs/tab-1/evaluate": () => new Response("boom", { status: 500 }),
      "DELETE /tabs/tab-1": () => new Response("nope", { status: 500 }),
    });
    await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub), {
      message: "Camofox POST tabs/tab-1/evaluate -> 500: boom",
    });
  } finally {
    stderr.restore();
  }

  assert.deepEqual(
    stderr.lines.map((line) => JSON.parse(line)),
    [
      {
        tab_leak: "tab-1",
        error: `Camofox DELETE tabs/tab-1?userId=${USER_ID} -> 500: nope`,
      },
    ],
  );
});
test("assertAllowedNavigation: сбой на том же адресе - причина в тексте, без redirected", async () => {
  const target = "https://no-such-host.invalid/article";

  await assert.rejects(assertAllowedNavigation(target, target), {
    message: `URL blocked: Unresolvable hostname: no-such-host.invalid at ${target}`,
  });
});

test("assertAllowedNavigation: другой адрес - причина и redirected to", async () => {
  const requested = "https://93.184.216.34/article";
  const target = "http://10.0.0.5/internal";

  await assert.rejects(assertAllowedNavigation(target, requested), {
    message: `URL blocked: redirected to ${target}: Blocked IP: 10.0.0.5`,
  });
});

test("doFetch: about:blank до коммита навигации - проверка повторяется", async () => {
  let step = 0;
  const { calls, locations, fetchStub } = camofox(
    { "POST /tabs/tab-1/evaluate": readabilityRoute("t", "body") },
    () => (++step === 1 ? "about:blank" : PUBLIC_URL),
  );
  const pauses: number[] = [];
  const pause = async (ms: number) => {
    pauses.push(ms);
  };

  const result = await doFetch(PUBLIC_URL, FAST, fetchStub, pause);

  assert.equal(result.text, "body");
  assert.deepEqual(locations, ["about:blank", PUBLIC_URL]);
  assert.deepEqual(pauses, [0, 100]);
  assert.equal(deleteCalls(calls).length, 1);
});

test("doFetch: навигация так и не закоммитилась - внятная ошибка, таб закрыт", async () => {
  for (const pending of ["about:blank", ""]) {
    const { calls, locations, fetchStub } = camofox({}, () => pending);
    const pauses: number[] = [];
    const pause = async (ms: number) => {
      pauses.push(ms);
    };

    await assert.rejects(doFetch(PUBLIC_URL, FAST, fetchStub, pause), {
      message: `Camofox tab tab-1: navigation did not commit after 5 checks (location: ${JSON.stringify(pending)})`,
    });
    assert.deepEqual(locations, [pending, pending, pending, pending, pending]);
    assert.deepEqual(pauses, [0, 100, 100, 100, 100]);
    assert.equal(deleteCalls(calls).length, 1);
  }
});

test("doFetch: --schema строит ref-table до extract и закрывает таб", async () => {
  const { calls, fetchStub } = camofox({
    "GET /tabs/tab-1/snapshot": () => Response.json({ ok: true }),
    "POST /tabs/tab-1/extract": () => Response.json({ title: "Hello" }),
  });

  const result = await doFetch(
    PUBLIC_URL,
    { ...FAST, schema: '{"title":"string"}' },
    fetchStub,
  );

  assert.equal(result.format, "schema");
  assert.deepEqual(
    calls.map((call) => `${call.method} ${new URL(call.url).pathname}`),
    [
      "POST /tabs",
      "GET /tabs/tab-1/snapshot",
      "POST /tabs/tab-1/extract",
      "DELETE /tabs/tab-1",
    ],
  );
});

test("doFetch: --schema - провал snapshot для ref-table -> ошибка шага, таб закрыт", async () => {
  const { calls, fetchStub } = camofox({
    "GET /tabs/tab-1/snapshot": () => new Response("no tab", { status: 500 }),
  });

  await assert.rejects(
    doFetch(PUBLIC_URL, { ...FAST, schema: '{"title":"string"}' }, fetchStub),
    {
      message: `Camofox schema: ref table snapshot failed: Camofox GET tabs/tab-1/snapshot?userId=${USER_ID} -> 500: no tab`,
    },
  );
  assert.equal(deleteCalls(calls).length, 1);
  assert.equal(
    calls.some((call) => call.url.endsWith("/extract")),
    false,
  );
});
