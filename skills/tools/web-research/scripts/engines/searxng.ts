import {
  num,
  socialBlocked,
  type Opts,
  type SearchResult,
} from "../lib/common.ts";

const SEARXNG = process.env.SEARXNG_URL || "http://localhost:9388";
const REQUEST_TIMEOUT_MS = 20000;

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

export function pickEngines(pool: string[], count: number): string[] {
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, Math.min(count, shuffled.length));
}

function searchUrl(query: string, opts: Opts, engines: string): URL {
  const url = new URL(`${SEARXNG}/search`);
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

async function ask(url: URL, doFetch: FetchLike): Promise<any[]> {
  const response = await doFetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`SearXNG ${response.status}: ${body.slice(0, 200)}`);
  }
  const payload: { results?: any[] } = await response.json();
  return payload?.results ?? [];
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
  let results = await ask(searchUrl(query, opts, engineQuery(opts)), doFetch);
  if (!opts.engines && results.length === 0) {
    results = await ask(searchUrl(query, opts, ENGINE_STABLE), doFetch);
  }
  return results
    .map((result): SearchResult => ({
      title: result.title,
      url: result.url,
      snippet: String(result.content ?? "").trim(),
      engine: result.engine,
    }))
    .filter((result) => !socialBlocked(result.url))
    .slice(0, num(opts.max, 10));
}
