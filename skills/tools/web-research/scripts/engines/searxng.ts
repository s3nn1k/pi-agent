import {
  num,
  socialBlocked,
  type Opts,
  type SearchResult,
} from "../lib/common.ts";

export const SEARXNG_URL = process.env.SEARXNG_URL || "http://localhost:9388";
const REQUEST_TIMEOUT_MS = 20000;
const DEFAULT_MAX_RESULTS = 10;

const DEFAULT_POOL = [
  "bing",
  "duckduckgo",
  "brave",
  "mojeek",
  "qwant",
  "startpage",
  "yahoo",
  "yandex",
  "dogpile",
  "infospace",
  "privacywall",
  "presearch",
  "yep",
  "crowdview",
  "mwmbl",
  "ayo",
  "resulthunter",
  "searchtoday",
  "tusksearch",
  "vuhuv",
  "gabanza",
  "reloado",
  "fynd",
];

export const ENGINE_POOL = (
  process.env.SEARXNG_POOL ? process.env.SEARXNG_POOL.split(",") : DEFAULT_POOL
)
  .map((name) => name.trim())
  .filter(Boolean);

export const ENGINE_STABLE = process.env.SEARXNG_ENGINES || "bing,qwant,mojeek";

const ENGINE_SUBSET = Math.max(1, num(process.env.SEARXNG_SUBSET, 3));

export type FetchLike = (url: URL, init: RequestInit) => Promise<Response>;

type SearchResponse = {
  results: any[];
  unresponsiveEngines: string[];
  error?: string;
};

export function maxResults(opts: Opts): number {
  if (opts.max === undefined) return DEFAULT_MAX_RESULTS;
  const value = Number(opts.max);
  if (!Number.isInteger(value) || value < 1)
    throw new Error("--max must be a positive integer");
  return value;
}

function engineNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (Array.isArray(entry) ? String(entry[0]) : String(entry)))
    .filter(Boolean);
}

export function pickEngines(pool: string[], count: number): string[] {
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, Math.min(count, shuffled.length));
}

function searchUrl(query: string, opts: Opts, engines: string): URL {
  const url = new URL(`${SEARXNG_URL}/search`);
  const params: Record<string, string | undefined> = {
    q: query,
    format: "json",
    language: opts.lang === undefined ? undefined : String(opts.lang),
    time_range: opts.time === undefined ? undefined : String(opts.time),
    engines: engines || undefined,
  };
  for (const [name, value] of Object.entries(params)) {
    if (value) url.searchParams.set(name, value);
  }
  return url;
}

async function ask(url: URL, doFetch: FetchLike): Promise<SearchResponse> {
  const response = await doFetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`SearXNG ${response.status}: ${body.slice(0, 200)}`);
  }
  const body = await response.text();
  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error(`SearXNG: unexpected payload ${body.slice(0, 200)}`);
  }
  if (!Array.isArray(payload?.results))
    throw new Error(
      `SearXNG: unexpected payload ${JSON.stringify(payload).slice(0, 200)}`,
    );
  return {
    results: payload.results,
    unresponsiveEngines: engineNames(payload.unresponsive_engines),
    error: payload.error === undefined ? undefined : String(payload.error),
  };
}

export function engineQuery(
  opts: Opts,
  pool: string[] = ENGINE_POOL,
  subset: number = ENGINE_SUBSET,
  stable: string = ENGINE_STABLE,
): string {
  return String(opts.engines || pickEngines(pool, subset).join(",") || stable);
}

export async function searchResults(
  query: string,
  opts: Opts,
  doFetch: FetchLike = fetch,
): Promise<SearchResult[]> {
  const max = maxResults(opts);
  let engines = engineQuery(opts);
  let response = await ask(searchUrl(query, opts, engines), doFetch);
  if (!opts.engines && response.results.length === 0) {
    engines = ENGINE_STABLE;
    response = await ask(searchUrl(query, opts, engines), doFetch);
  }
  if (response.results.length === 0) {
    if (response.error !== undefined)
      throw new Error(`SearXNG: ${response.error}`);
    if (response.unresponsiveEngines.length > 0)
      throw new Error(
        `SearXNG: no results, engines unavailable: ${response.unresponsiveEngines.join(", ")}`,
      );
    process.stderr.write(
      `${JSON.stringify({ note: "searxng: no results", engines: engines.split(",").length })}\n`,
    );
    return [];
  }
  return response.results
    .map((result): SearchResult => ({
      title: result.title,
      url: result.url,
      snippet: String(result.content ?? "").trim(),
      engine: result.engine,
    }))
    .filter((result) => !socialBlocked(result.url))
    .slice(0, max);
}
