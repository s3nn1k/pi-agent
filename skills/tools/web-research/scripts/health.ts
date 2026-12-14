import {
  CAMOFOX_URL,
  camofoxAuthorized,
  type HttpFetch,
} from "./engines/camofox.ts";
import { SEARXNG_URL } from "./engines/searxng.ts";
import { errMsg } from "./lib/common.ts";

const HEALTH_TIMEOUT_MS = 3000;

export async function health(doFetch: HttpFetch = fetch) {
  return {
    searxng: await ping(`${SEARXNG_URL}/search?format=json&q=health`, doFetch),
    camofox: await ping(`${CAMOFOX_URL}/health`, doFetch),
    camofox_auth: camofoxAuthorized,
  };
}

async function ping(url: string, doFetch: HttpFetch): Promise<string> {
  try {
    const response = await doFetch(url, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return response.ok ? "ok" : `http-${response.status}`;
  } catch (err) {
    return `down: ${errMsg(err)}`;
  }
}
