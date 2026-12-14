#!/usr/bin/env node
import "./lib/env.ts";
import {
  errMsg,
  out,
  parseArgs,
  renderResults,
  type FetchResult,
  type Opts,
  type SearchResult,
} from "./lib/common.ts";
import * as camofox from "./engines/camofox.ts";
import * as searxng from "./engines/searxng.ts";
import { health } from "./health.ts";
import { init } from "./init.ts";
import { research } from "./research.ts";

const USAGE = `
Usage:
  web init
  web search   <query>  [--max N] [--time day|week|month|year] [--lang xx] [--engines a,b] [--raw]
  web fetch    <url>    [--format readability|text|html|snapshot] [--selector CSS] [--schema JSON]
                        [--scroll] [--wait ms] [--max-chars N]
  web research <query>  [--sources M] [--budget-chars N] [--no-browse]
  web health
`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { opts, positional } = parseArgs(rest);
  try {
    switch (cmd) {
      case "init":
        return await init();
      case "search":
        return out(await searchCmd(positional.join(" "), opts));
      case "fetch":
        return out(await fetchCmd(positional[0], opts));
      case "research":
        return out(await research(positional.join(" "), opts));
      case "health":
        return out(await health());
      default:
        process.stderr.write(USAGE);
        process.exit(cmd ? 1 : 0);
    }
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ error: errMsg(err) })}\n`);
    process.exit(1);
  }
}

async function searchCmd(
  query: string,
  opts: Opts,
): Promise<string | SearchResult[]> {
  if (!query) throw new Error("query required");
  const results = await searxng.searchResults(query, opts);
  return opts.raw ? results : renderResults(results);
}

async function fetchCmd(
  url: string | undefined,
  opts: Opts,
): Promise<FetchResult> {
  if (!url) throw new Error("url required");
  return camofox.doFetch(url, opts);
}

main();
