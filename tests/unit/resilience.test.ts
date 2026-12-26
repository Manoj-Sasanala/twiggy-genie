import { describe, expect, it, vi } from "vitest";
import type { LanguageModel } from "ai";
import {
  executeWithResilience,
  isTransientLlmError,
} from "@/lib/agent/run-turn";
import { getFallbackLanguageModel, type ResolvedLanguageModel } from "@/lib/agent/provider";

const primary: ResolvedLanguageModel = {
  provider: "meta",
  modelId: "muse-ember-1.1",
  model: {} as LanguageModel,
};

const fallback: ResolvedLanguageModel = {
  provider: "gemini",
  modelId: "gemini-2.5-flash",
  model: {} as LanguageModel,
};

describe("isTransientLlmError", () => {
  it("recognizes rate limits, 5xx, timeouts, and network errors", () => {
    expect(isTransientLlmError(new Error("HTTP 429 Too Many Requests"))).toBe(true);
    expect(isTransientLlmError(new Error("503 Service Unavailable"))).toBe(true);
    expect(isTransientLlmError(new Error("Request timed out"))).toBe(true);
    expect(isTransientLlmError({ statusCode: 502, message: "Bad gateway" })).toBe(true);
    const abortErr = new Error("Aborted");
    abortErr.name = "TimeoutError";
    expect(isTransientLlmError(abortErr)).toBe(true);
  });

  it("does not classify 4xx validation errors as transient", () => {
    expect(isTransientLlmError(new Error("Invalid API key"))).toBe(false);
    expect(isTransientLlmError({ statusCode: 400, message: "Bad request" })).toBe(false);
  });
});

describe("executeWithResilience", () => {
  it("retries once on transient failure before any side effects and succeeds", async () => {
    const delays: number[] = [];
    let calls = 0;

    const outcome = await executeWithResilience({
      primary,
      fallback,
      hasSideEffects: () => false,
      sleep: async (ms) => {
        delays.push(ms);
      },
      jitterMs: () => 512,
      run: async (resolved) => {
        calls++;
        if (calls === 1) {
          throw new Error("429 rate limit exceeded");
        }
        return `ok:${resolved.provider}`;
      },
    });

    expect(outcome.value).toBe("ok:meta");
    expect(outcome.fallbackUsed).toBe(false);
    expect(outcome.attempts).toBe(2);
    expect(delays).toEqual([512]);
  });

  it("falls back to secondary provider after retry fails with no side effects", async () => {
    let calls = 0;

    const outcome = await executeWithResilience({
      primary,
      fallback,
      hasSideEffects: () => false,
      sleep: async () => {},
      jitterMs: () => 400,
      run: async (resolved) => {
        calls++;
        if (resolved.provider === "meta") {
          throw new Error("503 overloaded");
        }
        return `fallback:${resolved.provider}`;
      },
    });

    expect(calls).toBe(3);
    expect(outcome.value).toBe("fallback:gemini");
    expect(outcome.resolved.provider).toBe("gemini");
    expect(outcome.fallbackUsed).toBe(true);
    expect(outcome.attempts).toBe(3);
  });

  it("does NOT retry or fall back after a mutation or streamed text occurred", async () => {
    let mutated = false;
    const run = vi.fn(async () => {
      mutated = true;
      throw new Error("503 overloaded after add_to_cart");
    });

    await expect(
      executeWithResilience({
        primary,
        fallback,
        hasSideEffects: () => mutated,
        sleep: async () => {},
        run,
      }),
    ).rejects.toThrow("503 overloaded after add_to_cart");

    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("getFallbackLanguageModel", () => {
  it("returns null when no secondary API key is configured", () => {
    const savedGemini = process.env.GEMINI_API_KEY;
    const savedGroq = process.env.GROQ_API_KEY;
    const savedOpenRouter = process.env.OPENROUTER_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;

    try {
      expect(getFallbackLanguageModel("meta")).toBeNull();
    } finally {
      if (savedGemini !== undefined) process.env.GEMINI_API_KEY = savedGemini;
      if (savedGroq !== undefined) process.env.GROQ_API_KEY = savedGroq;
      if (savedOpenRouter !== undefined) {
        process.env.OPENROUTER_API_KEY = savedOpenRouter;
      }
    }
  });
});
