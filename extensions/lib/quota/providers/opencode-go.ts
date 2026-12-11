import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { QuotaProvider, QuotaSnapshot, QuotaWindow } from "../types";

const PROVIDER_ID = "opencode-go";
const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

const WINDOW_BY_METER: Record<string, string> = {
  rolling: "5h",
  weekly: "wk",
  monthly: "mo",
};

interface UsageMeter {
  status?: string;
  percent?: number;
  resetsAt?: string;
}

interface UsageResponse {
  usage?: Record<string, UsageMeter | undefined>;
}

function isActive(ctx: ExtensionContext): boolean {
  return ctx.modelRegistry.getProviderAuthStatus(PROVIDER_ID).configured;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function toQuotaWindow(
  label: string,
  meter: UsageMeter | undefined,
): QuotaWindow | undefined {
  if (typeof meter?.percent !== "number" || !Number.isFinite(meter.percent)) {
    return undefined;
  }
  const resetMs =
    typeof meter.resetsAt === "string" ? Date.parse(meter.resetsAt) : NaN;
  return {
    label,
    usedPercent: clampPercent(meter.percent),
    ...(Number.isFinite(resetMs) ? { resetAtMs: resetMs } : {}),
  };
}

async function fetchQuota(
  signal: AbortSignal,
  ctx: ExtensionContext,
): Promise<QuotaSnapshot> {
  const key = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID);
  if (!key)
    throw new Error("no OpenCode Go credential: run /login opencode-go");

  const response = await fetch(USAGE_URL, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal,
  });
  if (!response.ok)
    throw new Error(`/zen/go/v1/usage -> HTTP ${response.status}`);

  const payload = (await response.json()) as UsageResponse;
  const windows = Object.entries(WINDOW_BY_METER)
    .map(([meter, label]) => toQuotaWindow(label, payload.usage?.[meter]))
    .filter((window): window is QuotaWindow => window !== undefined);
  if (windows.length === 0) {
    throw new Error("unexpected /zen/go/v1/usage schema");
  }

  return { providerId: PROVIDER_ID, windows };
}

export const opencodeGoProvider: QuotaProvider = {
  id: PROVIDER_ID,
  isActive,
  fetchQuota,
};
