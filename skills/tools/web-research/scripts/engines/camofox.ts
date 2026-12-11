import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  errMsg,
  num,
  SCRIPTS_DIR,
  sleep,
  truncate,
  type FetchResult,
  type Opts,
} from "../lib/common.ts";
import { validateUrlWithDns } from "../lib/url-validation.mjs";

const CAMOFOX_URL = process.env.CAMOFOX_URL || "http://localhost:9377";
const CAMOFOX_API_KEY = process.env.CAMOFOX_API_KEY || "";
const USER_ID = process.env.CAMOFOX_USER_ID || "web-bot";
const SESSION_KEY = "default";
export const HTTP_TIMEOUT_MS = 60000;
const DEFAULT_WAIT_MS = 800;
const DEFAULT_MAX_CHARS = 20000;
const TEXT_EXPRESSION = 'document.body?.innerText || ""';

export type HttpFetch = (
  input: string | URL,
  init: RequestInit,
) => Promise<Response>;

type PageFormat = "readability" | "text" | "html" | "snapshot";

type PageRequest = {
  format: PageFormat;
  selector?: string;
  schema?: unknown;
};

type TabContent = {
  text: string;
  title: string;
  selectorMatched?: number;
};

type RequestOptions = {
  body?: Record<string, unknown>;
  auth?: boolean;
};

type Pause = (ms: number) => Promise<void>;

function pageFormat(opts: Opts): PageFormat {
  const value = opts.format === undefined ? "readability" : String(opts.format);
  switch (value) {
    case "readability":
    case "text":
    case "html":
    case "snapshot":
      return value;
    default:
      throw new Error(
        `--format must be readability|text|html|snapshot (got "${value}")`,
      );
  }
}

function pageRequest(opts: Opts): PageRequest {
  return {
    format: pageFormat(opts),
    selector: opts.selector ? String(opts.selector) : undefined,
    schema: opts.schema ? parseSchema(opts.schema) : undefined,
  };
}

function reportedFormat(page: PageRequest): string {
  if (page.selector) return "selector";
  if (page.schema !== undefined) return "schema";
  return page.format;
}

function parseJson(value: unknown): any {
  try {
    return JSON.parse(String(value ?? "null"));
  } catch {
    return null;
  }
}

function parseSchema(raw: unknown): unknown {
  try {
    return JSON.parse(String(raw));
  } catch (err) {
    throw new Error(`--schema must be JSON: ${errMsg(err)}`);
  }
}

async function request(
  doRequest: HttpFetch,
  method: string,
  path: string,
  { body, auth = false }: RequestOptions = {},
): Promise<any> {
  const headers: Record<string, string> = body
    ? { "Content-Type": "application/json" }
    : {};
  if (auth && CAMOFOX_API_KEY)
    headers.Authorization = `Bearer ${CAMOFOX_API_KEY}`;
  const init: RequestInit = {
    method,
    headers,
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  };
  if (body) init.body = JSON.stringify(body);
  const response = await doRequest(`${CAMOFOX_URL}/${path}`, init);
  const text = await response.text();
  if (!response.ok)
    throw new Error(
      `Camofox ${method} ${path} -> ${response.status}: ${text.slice(0, 200)}`,
    );
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function createTab(doRequest: HttpFetch, url: string): Promise<string> {
  const created = await request(doRequest, "POST", "tabs", {
    body: { userId: USER_ID, sessionKey: SESSION_KEY, url },
  });
  if (!created?.tabId)
    throw new Error(
      `Camofox create-tab failed: ${JSON.stringify(created).slice(0, 200)}`,
    );
  return created.tabId;
}

async function evaluate(
  doRequest: HttpFetch,
  tabId: string,
  step: string,
  expression: string,
): Promise<string> {
  const evaluated = await request(doRequest, "POST", `tabs/${tabId}/evaluate`, {
    auth: true,
    body: { userId: USER_ID, expression },
  });
  if (typeof evaluated?.result !== "string")
    throw new Error(
      `Camofox ${step} evaluate returned unexpected payload: ${JSON.stringify(evaluated).slice(0, 200)}`,
    );
  return evaluated.result;
}

async function readReadability(
  doRequest: HttpFetch,
  tabId: string,
): Promise<{ title: string; text: string } | null> {
  const source = await readFile(
    join(SCRIPTS_DIR, "camofox/Readability.js"),
    "utf-8",
  );
  const expression = `${source}; var a=new Readability(document.cloneNode(true)).parse(); JSON.stringify({title:a&&a.title,text:a&&a.textContent,length:a&&a.length})`;
  const raw = await evaluate(doRequest, tabId, "readability", expression);
  const parsed = parseJson(raw);
  if (!parsed)
    throw new Error(
      `Camofox readability result is not JSON: ${raw.slice(0, 200)}`,
    );
  if (typeof parsed.text !== "string") return null;
  return { title: String(parsed.title ?? ""), text: parsed.text };
}

async function readSelector(
  doRequest: HttpFetch,
  tabId: string,
  selector: string,
): Promise<TabContent> {
  const expression = `(()=>{const els=Array.from(document.querySelectorAll(${JSON.stringify(selector)}));return JSON.stringify({count:els.length,text:els.map(e=>e.innerText||'').join('\\n\\n')})})()`;
  const raw = await evaluate(doRequest, tabId, "selector", expression);
  const parsed = parseJson(raw);
  if (!parsed)
    throw new Error(
      `Camofox selector result is not JSON: ${raw.slice(0, 200)}`,
    );
  if (typeof parsed.text !== "string")
    throw new Error(
      `Camofox selector result has no text: ${JSON.stringify(parsed).slice(0, 200)}`,
    );
  return {
    text: parsed.text,
    title: "",
    selectorMatched: num(parsed.count, 0),
  };
}

async function readSchema(
  doRequest: HttpFetch,
  tabId: string,
  schema: unknown,
): Promise<TabContent> {
  const extracted = await request(doRequest, "POST", `tabs/${tabId}/extract`, {
    body: { userId: USER_ID, schema },
  });
  return { text: JSON.stringify(extracted, null, 2), title: "" };
}

async function readTab(
  doRequest: HttpFetch,
  tabId: string,
  page: PageRequest,
): Promise<TabContent> {
  if (page.selector) return readSelector(doRequest, tabId, page.selector);
  if (page.schema !== undefined)
    return readSchema(doRequest, tabId, page.schema);
  switch (page.format) {
    case "snapshot": {
      const snapshot = await request(
        doRequest,
        "GET",
        `tabs/${tabId}/snapshot?userId=${USER_ID}`,
      );
      return {
        text:
          typeof snapshot === "string"
            ? snapshot
            : (snapshot?.snapshot ?? JSON.stringify(snapshot)),
        title: String(snapshot?.title ?? ""),
      };
    }
    case "html":
      return {
        text: await evaluate(
          doRequest,
          tabId,
          "html",
          "document.documentElement.outerHTML",
        ),
        title: "",
      };
    case "text":
      return {
        text: await evaluate(doRequest, tabId, "text", TEXT_EXPRESSION),
        title: "",
      };
    case "readability": {
      const readable = await readReadability(doRequest, tabId);
      if (readable?.text) return readable;
      return {
        text: await evaluate(
          doRequest,
          tabId,
          "readability-fallback",
          TEXT_EXPRESSION,
        ),
        title: readable?.title ?? "",
      };
    }
  }
}

export async function doFetch(
  url: string | undefined,
  opts: Opts = {},
  doRequest: HttpFetch = fetch,
  pause: Pause = sleep,
): Promise<FetchResult> {
  if (!url) throw new Error("url required");
  const page = pageRequest(opts);
  const urlCheck = await validateUrlWithDns(url);
  if (!urlCheck.valid) throw new Error(`URL blocked: ${urlCheck.reason}`);

  const tabId = await createTab(doRequest, url);
  try {
    if (opts.scroll)
      await request(doRequest, "POST", `tabs/${tabId}/scroll`, {
        body: { userId: USER_ID, direction: "down" },
      });
    await pause(num(opts.wait, DEFAULT_WAIT_MS));
    const content = await readTab(doRequest, tabId, page);
    const result: FetchResult = {
      url,
      title: content.title,
      text: truncate(content.text, num(opts["max-chars"], DEFAULT_MAX_CHARS)),
      chars: content.text.length,
      browser: "camofox",
      format: reportedFormat(page),
      engine: "camofox",
    };
    if (content.selectorMatched !== undefined)
      result.selectorMatched = content.selectorMatched;
    return result;
  } finally {
    await request(doRequest, "DELETE", `tabs/${tabId}?userId=${USER_ID}`).catch(
      () => {},
    );
  }
}
