import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { quotaProviders } from "./providers/registry.ts";
import type { QuotaProvider, QuotaSnapshot } from "./types";

const SNAPSHOT_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
const ACTIVE_RECHECK_MS = 60_000;
export const ERROR_RETRY_MS = 30_000;

export interface QuotaCacheEntry {
  snapshot: QuotaSnapshot;
  fetchedAtMs: number;
  error?: string;
}

export interface RefreshOptions {
  maxAgeMs?: number;
  timeoutMs?: number;
  keepOnError?: boolean;
}

const cache = new Map<string, QuotaCacheEntry>();
const inFlight = new Map<string, Promise<void>>();

let activeCache: QuotaProvider[] = [];
let activeCheckedAt = 0;

export function getActiveQuotaProviders(
  ctx: ExtensionContext,
): QuotaProvider[] {
  if (Date.now() - activeCheckedAt > ACTIVE_RECHECK_MS) {
    activeCheckedAt = Date.now();
    activeCache = quotaProviders.filter((provider) => provider.isActive(ctx));
  }
  return activeCache;
}

export function getQuotaEntry(providerId: string): QuotaCacheEntry | undefined {
  return cache.get(providerId);
}

function isFetchDue(
  entry: QuotaCacheEntry | undefined,
  maxAgeMs: number,
): boolean {
  if (!entry) return true;
  const age = Date.now() - entry.fetchedAtMs;
  return age >= (entry.error ? Math.min(maxAgeMs, ERROR_RETRY_MS) : maxAgeMs);
}

function fetchSignal(
  sessionSignal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return sessionSignal ? AbortSignal.any([sessionSignal, timeout]) : timeout;
}

async function loadProviderSnapshot(
  provider: QuotaProvider,
  ctx: ExtensionContext,
  sessionSignal: AbortSignal | undefined,
  options: RefreshOptions,
): Promise<void> {
  try {
    const snapshot = await provider.fetchQuota(
      fetchSignal(sessionSignal, options.timeoutMs ?? FETCH_TIMEOUT_MS),
      ctx,
    );
    cache.set(provider.id, { snapshot, fetchedAtMs: Date.now() });
  } catch (error) {
    if (sessionSignal?.aborted) return;
    if (options.keepOnError) return;
    const message = error instanceof Error ? error.message : String(error);
    const previous = cache.get(provider.id);
    if (previous) {
      previous.error = message;
      previous.fetchedAtMs = Date.now();
    } else {
      cache.set(provider.id, {
        snapshot: { providerId: provider.id, windows: [] },
        fetchedAtMs: Date.now(),
        error: message,
      });
    }
  }
}

function refreshProvider(
  provider: QuotaProvider,
  ctx: ExtensionContext,
  sessionSignal: AbortSignal | undefined,
  options: RefreshOptions,
): Promise<void> {
  const inProgress = inFlight.get(provider.id);
  if (inProgress) return inProgress;
  const pending = loadProviderSnapshot(
    provider,
    ctx,
    sessionSignal,
    options,
  ).finally(() => {
    if (inFlight.get(provider.id) === pending) inFlight.delete(provider.id);
  });
  inFlight.set(provider.id, pending);
  return pending;
}

export async function refreshQuotas(
  ctx: ExtensionContext,
  sessionSignal?: AbortSignal,
  options: RefreshOptions = {},
): Promise<void> {
  const maxAgeMs = options.maxAgeMs ?? SNAPSHOT_TTL_MS;
  const targets = getActiveQuotaProviders(ctx).filter((provider) =>
    isFetchDue(cache.get(provider.id), maxAgeMs),
  );
  await Promise.all(
    targets.map((provider) =>
      refreshProvider(provider, ctx, sessionSignal, options),
    ),
  );
}
