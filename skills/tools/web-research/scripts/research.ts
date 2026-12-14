import {
  errMsg,
  num,
  renderDigest,
  renderSnippets,
  type FetchResult,
  type Opts,
  type ResearchResult,
  type ResearchSource,
  type SearchResult,
} from "./lib/common.ts";
import * as camofox from "./engines/camofox.ts";
import * as searxng from "./engines/searxng.ts";

const DEFAULT_SOURCES = 3;
const DEFAULT_BUDGET_CHARS = 12000;
const SUFFICIENT_SNIPPETS_CHARS = 600;

export type ResearchDeps = {
  search?: (query: string, opts: Opts) => Promise<SearchResult[]>;
  fetch?: (url: string, opts: Opts) => Promise<FetchResult>;
};

export async function research(
  query: string,
  opts: Opts = {},
  deps: ResearchDeps = {},
): Promise<ResearchResult> {
  if (!query) throw new Error("query required");
  const sources = num(opts.sources, DEFAULT_SOURCES);
  const perSource = Math.floor(
    num(opts["budget-chars"], DEFAULT_BUDGET_CHARS) / sources,
  );
  const search =
    deps.search ?? ((q: string, o: Opts) => searxng.searchResults(q, o));
  const results = await search(query, { lang: opts.lang, max: sources * 2 });
  if (results.length === 0)
    return { query, digest: "No results.", sources: [] };

  const top = results.slice(0, sources);
  const snippets = top.map((result) => result.snippet).filter(Boolean);
  if (opts["no-browse"] || looksSelfSufficient(query, snippets)) {
    return {
      query,
      browsed: false,
      digest: renderSnippets(query, top),
      sources: top.map(sourceMeta),
    };
  }

  const fetchPage =
    deps.fetch ?? ((url: string, o: Opts) => camofox.doFetch(url, o));
  const fetched: ResearchSource[] = [];
  for (const result of top) {
    fetched.push(await fetchedSource(result, perSource, fetchPage));
  }
  return {
    query,
    browsed: true,
    digest: renderDigest(query, fetched, perSource),
    sources: fetched,
  };
}

async function fetchedSource(
  result: SearchResult,
  perSource: number,
  fetchPage: (url: string, opts: Opts) => Promise<FetchResult>,
): Promise<ResearchSource> {
  try {
    const page = await fetchPage(result.url, {
      format: "readability",
      "max-chars": perSource,
    });
    return {
      ...sourceMeta(result),
      fetched: {
        title: page.title,
        text: page.text,
        browser: page.browser,
        chars: page.chars,
        engine: page.engine,
      },
    };
  } catch (err) {
    return { ...sourceMeta(result), fetched: { error: errMsg(err) } };
  }
}

function looksSelfSufficient(query: string, snippets: string[]): boolean {
  const blob = snippets.join(" ");
  if (blob.length <= SUFFICIENT_SNIPPETS_CHARS) return false;
  const terms = query
    .toLowerCase()
    .split(/\W+/)
    .filter((term) => term.length > 3);
  if (terms.length === 0) return false;
  const haystack = blob.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

const sourceMeta = (result: SearchResult) => ({
  title: result.title,
  url: result.url,
  snippet: result.snippet,
  engine: result.engine,
});
