import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export type LlmProviderName = "meta" | "gemini" | "groq" | "openrouter";

export interface ResolvedLanguageModel {
  provider: LlmProviderName;
  modelId: string;
  model: LanguageModel;
}

interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

// Conservative approximate public API pricing (USD per 1M tokens) for eval reporting.
const PRICING_TABLE: Record<string, ModelPricing> = {
  "meta:muse-ember-1.1": { inputPerMillionUsd: 0.07, outputPerMillionUsd: 0.35 },
  "meta:muse-ember-1.0": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.5 },
  "meta:muse-spark-1.3": { inputPerMillionUsd: 1.25, outputPerMillionUsd: 4.25 },
  "meta:muse-spark-1.2": { inputPerMillionUsd: 1.25, outputPerMillionUsd: 4.25 },
  "meta:muse-spark-1.1": { inputPerMillionUsd: 1.25, outputPerMillionUsd: 4.25 },
  "gemini:gemini-2.5-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
  "gemini:gemini-2.5-flash-lite": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
  "gemini:gemini-2.0-flash": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
  "groq:llama-3.3-70b-versatile": { inputPerMillionUsd: 0.59, outputPerMillionUsd: 0.79 },
  "groq:openai/gpt-oss-120b": { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 },
  "openrouter:google/gemini-2.5-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
  "openrouter:meta-llama/llama-3.3-70b-instruct": {
    inputPerMillionUsd: 0.12,
    outputPerMillionUsd: 0.3,
  },
};

const DEFAULT_PRICING: ModelPricing = {
  inputPerMillionUsd: 0.3,
  outputPerMillionUsd: 2.5,
};

function normalizeProvider(raw?: string): LlmProviderName {
  const value = (raw ?? "meta").trim().toLowerCase();
  if (value === "meta") return "meta";
  if (value === "groq") return "groq";
  if (value === "openrouter") return "openrouter";
  return "gemini";
}

export function getProviderConfig(): {
  provider: LlmProviderName;
  modelId: string;
} {
  const provider = normalizeProvider(process.env.LLM_PROVIDER);
  if (provider === "meta") {
    return {
      provider,
      modelId: process.env.META_MODEL?.trim() || "muse-ember-1.1",
    };
  }
  if (provider === "groq") {
    return {
      provider,
      modelId: process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile",
    };
  }
  if (provider === "openrouter") {
    return {
      provider,
      modelId: process.env.OPENROUTER_MODEL?.trim() || "google/gemini-2.5-flash",
    };
  }
  return {
    provider: "gemini",
    modelId: process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash",
  };
}

export function getLanguageModel(): ResolvedLanguageModel {
  const { provider, modelId } = getProviderConfig();

  if (provider === "meta") {
    const apiKey = (
      process.env.META_API_KEY ??
      process.env.MODEL_API_KEY ??
      ""
    ).trim();
    if (!apiKey) {
      throw new Error("META_API_KEY is required when LLM_PROVIDER=meta");
    }
    const meta = createOpenAICompatible({
      name: "meta",
      baseURL: process.env.META_BASE_URL?.trim() || "https://api.meta.ai/v1",
      apiKey,
    });
    return { provider, modelId, model: meta.chatModel(modelId) };
  }

  if (provider === "groq") {
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("GROQ_API_KEY is required when LLM_PROVIDER=groq");
    }
    const groq = createOpenAICompatible({
      name: "groq",
      baseURL: "https://api.groq.com/openai/v1",
      apiKey,
    });
    return { provider, modelId, model: groq.chatModel(modelId) };
  }

  if (provider === "openrouter") {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("OPENROUTER_API_KEY is required when LLM_PROVIDER=openrouter");
    }
    const openrouter = createOpenAICompatible({
      name: "openrouter",
      baseURL: "https://openrouter.ai/api/v1",
      apiKey,
      headers: {
        "HTTP-Referer": process.env.APP_BASE_URL?.trim() || "http://localhost:3000",
        "X-Title": "Twiggy Genie",
      },
    });
    return { provider, modelId, model: openrouter.chatModel(modelId) };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is required when LLM_PROVIDER=gemini");
  }
  const google = createGoogleGenerativeAI({ apiKey });
  return { provider: "gemini", modelId, model: google(modelId) };
}

export function estimateCostUsd(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const key = `${provider.toLowerCase()}:${model}`;
  const pricing = PRICING_TABLE[key] ?? DEFAULT_PRICING;
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * pricing.inputPerMillionUsd;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * pricing.outputPerMillionUsd;
  return Number((inputCost + outputCost).toFixed(6));
}
