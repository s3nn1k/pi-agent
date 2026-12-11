import type { QuotaProvider } from "../types";
import { opencodeGoProvider } from "./opencode-go.ts";
import { openaiCodexProvider } from "./openai-codex.ts";

export const quotaProviders: QuotaProvider[] = [
  opencodeGoProvider,
  openaiCodexProvider,
];
