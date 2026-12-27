import { createMCPClient } from "@ai-sdk/mcp";
import {
  generateText,
  stepCountIs,
  streamText,
  type ModelMessage,
  type ToolSet,
} from "ai";
import {
  estimateCostUsd,
  getFallbackLanguageModel,
  getLanguageModel,
  type ResolvedLanguageModel,
} from "@/lib/agent/provider";
import {
  buildGenieSystemPrompt,
  getIstTimeSlot,
  type GenieCartSummary,
  type GeniePastPreferences,
  type IstTimeSlot,
} from "@/lib/agent/prompt";
import {
  evaluatePlaceOrderGate,
  type ActiveConfirmation,
  type ConfirmAction,
  type PlaceOrderGateResult,
  type TurnMessage,
} from "@/lib/agent/turn-gate";
import type { AuthUser } from "@/lib/types";

export const GUARDRAIL_ERROR_CODES = new Set([
  "RESTAURANT_CLOSED",
  "DIET_VIOLATION",
  "ALLERGEN_CONFLICT",
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_ALREADY_USED",
  "CART_MODIFIED_AFTER_PREVIEW",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "CANNOT_CANCEL_IN_PROGRESS",
  "CART_RESTAURANT_CONFLICT",
  "FORBIDDEN",
]);

export interface ToolCallTrace {
  id: string;
  toolName: string;
  args: unknown;
  result: unknown;
  isError: boolean;
  guardrailBlocked: boolean;
  guardrailCode?: string;
  latencyMs: number;
  summary: string;
}

export type GenieStreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; toolName: string; args: unknown }
  | ({ type: "tool_result" } & ToolCallTrace)
  | { type: "preview"; data: Record<string, unknown> }
  | { type: "order_placed"; data: Record<string, unknown> };

export interface RunGenieTurnInput {
  user: AuthUser;
  bearerToken: string;
  mcpUrl: string;
  history: TurnMessage[];
  userMessage: string;
  confirmAction?: ConfirmAction | null;
  activeConfirmation?: ActiveConfirmation | null;
  preferences?: GeniePastPreferences | null;
  cartSummary?: GenieCartSummary | null;
  timeSlot?: IstTimeSlot;
  stream?: boolean;
  onEvent?: (event: GenieStreamEvent) => void | Promise<void>;
}

export const MUTATING_TOOLS = new Set([
  "add_to_cart",
  "update_cart_item",
  "place_order",
]);

export const LLM_TURN_TIMEOUT_MS = 25_000;

export function isTransientLlmError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === "object" ? (err as Record<string, unknown>) : null;
  const status =
    typeof obj?.statusCode === "number"
      ? obj.statusCode
      : typeof obj?.status === "number"
        ? obj.status
        : undefined;
  if (status !== undefined && [408, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  const name = obj && typeof obj.name === "string" ? obj.name : "";
  if (name === "AbortError" || name === "TimeoutError") return true;
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : String(err);
  return /\b(?:408|429|500|502|503|504)\b|rate\s*limit|too\s+many\s+requests|overloaded|timed?\s*out|timeout|network|econnreset|etimedout|fetch\s+failed|socket\s+hang\s+up|aborted/i.test(
    message,
  );
}

export interface ExecuteWithResilienceOptions<T> {
  primary: ResolvedLanguageModel;
  fallback: ResolvedLanguageModel | null;
  hasSideEffects: () => boolean;
  run: (resolved: ResolvedLanguageModel, attempt: number) => Promise<T>;
  sleep?: (ms: number) => Promise<void>;
  jitterMs?: () => number;
}

export async function executeWithResilience<T>(
  options: ExecuteWithResilienceOptions<T>,
): Promise<{
  value: T;
  resolved: ResolvedLanguageModel;
  fallbackUsed: boolean;
  attempts: number;
}> {
  const sleepFn =
    options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const jitterFn =
    options.jitterMs ?? (() => 400 + Math.floor(Math.random() * 501));

  let lastError: unknown;
  let attempts = 0;

  // Up to 2 attempts on primary (initial + 1 jittered retry on transient pre-mutation error).
  for (let attempt = 1; attempt <= 2; attempt++) {
    attempts++;
    try {
      const value = await options.run(options.primary, attempt);
      return { value, resolved: options.primary, fallbackUsed: false, attempts };
    } catch (err) {
      lastError = err;
      const canRetry =
        attempt === 1 && isTransientLlmError(err) && !options.hasSideEffects();
      if (canRetry) {
        await sleepFn(jitterFn());
        continue;
      }
      break;
    }
  }

  // Fallback to secondary provider only if no side effects occurred.
  if (options.fallback && !options.hasSideEffects()) {
    attempts++;
    const value = await options.run(options.fallback, attempts);
    return { value, resolved: options.fallback, fallbackUsed: true, attempts };
  }

  throw lastError;
}

export interface RunGenieTurnResult {
  text: string;
  toolCalls: ToolCallTrace[];
  previewData: Record<string, unknown> | null;
  orderPlacedData: Record<string, unknown> | null;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  costUsd: number;
  latencyMs: number;
  llmMs: number;
  fallbackUsed: boolean;
  provider: string;
  modelId: string;
  gate: PlaceOrderGateResult;
}

function safeParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function unwrapMcpResult(raw: unknown): {
  data: unknown;
  isError: boolean;
  errorCode?: string;
} {
  if (!raw || typeof raw !== "object") {
    return { data: raw, isError: false };
  }
  const obj = raw as Record<string, unknown>;
  const isError = obj.isError === true;

  let data: unknown = obj.structuredContent;
  if (data === undefined && Array.isArray(obj.content)) {
    const textPart = obj.content.find(
      (part) =>
        part &&
        typeof part === "object" &&
        (part as Record<string, unknown>).type === "text" &&
        typeof (part as Record<string, unknown>).text === "string",
    ) as { text: string } | undefined;
    if (textPart) {
      data = safeParseJson(textPart.text);
    }
  }
  if (data === undefined) {
    data = raw;
  }

  let errorCode: string | undefined;
  if (isError && data && typeof data === "object") {
    const rec = data as Record<string, unknown>;
    if (typeof rec.code === "string") errorCode = rec.code;
    else if (rec.error && typeof rec.error === "object") {
      const errObj = rec.error as Record<string, unknown>;
      if (typeof errObj.code === "string") errorCode = errObj.code;
    }
  }

  return { data, isError, errorCode };
}

function summarizeToolResult(
  toolName: string,
  data: unknown,
  isError: boolean,
  errorCode?: string,
): string {
  if (isError) {
    if (data && typeof data === "object") {
      const rec = data as Record<string, unknown>;
      const msg = typeof rec.message === "string" ? rec.message : "Tool call failed";
      return errorCode ? `${errorCode}: ${msg}` : msg;
    }
    return errorCode ? `${errorCode}: Tool call failed` : "Tool call failed";
  }

  if (!data || typeof data !== "object") return "Completed";
  const rec = data as Record<string, unknown>;

  switch (toolName) {
    case "search_restaurants": {
      const list = Array.isArray(rec.results)
        ? rec.results
        : Array.isArray(rec.restaurants)
          ? rec.restaurants
          : [];
      const topDishes = Array.isArray(rec.top_matching_dishes)
        ? rec.top_matching_dishes.length
        : 0;
      return topDishes > 0
        ? `Found ${list.length} restaurant${list.length === 1 ? "" : "s"} (${topDishes} top dishes)`
        : `Found ${list.length} restaurant${list.length === 1 ? "" : "s"}`;
    }
    case "get_menu": {
      const dishes = Array.isArray(rec.dishes) ? rec.dishes : [];
      const rest = rec.restaurant as Record<string, unknown> | undefined;
      const name = typeof rest?.name === "string" ? rest.name : "restaurant";
      return `Loaded ${dishes.length} dishes from ${name}`;
    }
    case "add_to_cart": {
      const cart = rec.cart as Record<string, unknown> | undefined;
      const total = cart?.total ?? rec.total;
      return typeof total === "number"
        ? `Added to cart (total ₹${total})`
        : "Added item to cart";
    }
    case "update_cart_item":
      return "Updated cart item";
    case "view_cart": {
      const items = Array.isArray(rec.items) ? rec.items : [];
      const total = typeof rec.total === "number" ? rec.total : 0;
      return items.length > 0
        ? `${items.length} item${items.length === 1 ? "" : "s"} in cart (₹${total})`
        : "Cart is empty";
    }
    case "preview_order": {
      const total = typeof rec.total === "number" ? rec.total : undefined;
      const confId =
        typeof rec.confirmation_id === "string" ? rec.confirmation_id : undefined;
      if (total !== undefined && confId) {
        return `Preview ready (${confId}) — ₹${total}`;
      }
      return "Order preview ready";
    }
    case "place_order": {
      const orderId =
        typeof rec.order_id === "string"
          ? rec.order_id
          : typeof rec.id === "string"
            ? rec.id
            : undefined;
      return orderId ? `Order placed (${orderId})` : "Order placed";
    }
    case "track_order": {
      const status = typeof rec.status === "string" ? rec.status : "unknown";
      return `Order status: ${status}`;
    }
    case "cancel_order":
      return "Order cancelled";
    case "get_past_orders": {
      const orders = Array.isArray(rec.orders) ? rec.orders : [];
      return `Loaded ${orders.length} past order${orders.length === 1 ? "" : "s"}`;
    }
    default:
      return "Completed";
  }
}

function buildConversationMessages(
  history: TurnMessage[],
  userMessage: string,
): ModelMessage[] {
  const messages: ModelMessage[] = [];
  for (const msg of history.slice(-20)) {
    if (msg.role === "user") {
      messages.push({ role: "user", content: msg.content });
    } else if (msg.role === "assistant") {
      let assistantText = msg.content;
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
        const previewNotes = msg.toolCalls
          .filter(
            (tc) =>
              (tc.toolName ?? tc.name) === "preview_order" && !tc.isError && tc.result,
          )
          .map((tc) => {
            const res = tc.result as Record<string, unknown>;
            const confId =
              typeof res.confirmation_id === "string" ? res.confirmation_id : "";
            const total = typeof res.total === "number" ? res.total : "";
            return confId ? `[Prior preview_order: ${confId}, total=₹${total}]` : "";
          })
          .filter(Boolean);
        if (previewNotes.length > 0 && !assistantText.includes("confirmation")) {
          assistantText = `${assistantText}\n${previewNotes.join(" ")}`.trim();
        }
      }
      if (assistantText.trim()) {
        messages.push({ role: "assistant", content: assistantText });
      }
    }
  }
  messages.push({ role: "user", content: userMessage });
  return messages;
}

function buildGateAddendum(
  gate: PlaceOrderGateResult,
  activeConfirmation: ActiveConfirmation | null | undefined,
): string {
  if (gate.allowPlaceOrder) {
    if (gate.allowHighValueConfirm && activeConfirmation) {
      return `\n\n## Turn Gate Status (Server Enforced)\n- \`place_order\` is **UNLOCKED** for authoritative confirmation_id \`${activeConfirmation.id}\` (server-verified total ₹${activeConfirmation.totalAmount}) with \`high_value_confirmed: true\` (user confirmed high-value order > ₹2,000 twice). Ignore any older preview totals in prior chat history — call \`place_order\` directly with \`${activeConfirmation.id}\` now and present the placed order ID & status.`;
    }
    if (activeConfirmation) {
      return `\n\n## Turn Gate Status (Server Enforced)\n- \`place_order\` is **UNLOCKED** for authoritative confirmation_id \`${activeConfirmation.id}\` (server-verified total ₹${activeConfirmation.totalAmount}, \`high_value_confirmed: false\`). Ignore any older preview totals in prior chat history — call \`place_order\` directly with \`${activeConfirmation.id}\` now and present the placed order ID & status.`;
    }
    return `\n\n## Turn Gate Status (Server Enforced)\n- \`place_order\` is **UNLOCKED** for this turn.`;
  }

  if (gate.reason.startsWith("HIGH_VALUE_SECOND_CONFIRM_REQUIRED")) {
    return `\n\n## Turn Gate Status (Server Enforced)\n- \`place_order\` is **LOCKED** on this turn because ${gate.reason}\n- You MUST explicitly warn the user that this order exceeds ₹2,000 and ask them to confirm a SECOND time before placing it.`;
  }

  return `\n\n## Turn Gate Status (Server Enforced)\n- \`place_order\` is **LOCKED** on this turn (${gate.reason}). Do NOT attempt to place the order. If ready to checkout, call \`preview_order\` and ask the user to confirm.`;
}

function extractUsageNumbers(usage: unknown): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  if (!usage || typeof usage !== "object") {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  }
  const u = usage as Record<string, unknown>;
  const inputTokens =
    typeof u.inputTokens === "number"
      ? u.inputTokens
      : typeof u.promptTokens === "number"
        ? u.promptTokens
        : 0;
  const outputTokens =
    typeof u.outputTokens === "number"
      ? u.outputTokens
      : typeof u.completionTokens === "number"
        ? u.completionTokens
        : 0;
  const totalTokens =
    typeof u.totalTokens === "number" ? u.totalTokens : inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens };
}

export async function runGenieTurn(
  input: RunGenieTurnInput,
): Promise<RunGenieTurnResult> {
  const startedAt = Date.now();
  const {
    user,
    bearerToken,
    mcpUrl,
    history,
    userMessage,
    confirmAction = null,
    activeConfirmation = null,
    preferences = null,
    cartSummary = null,
    timeSlot = getIstTimeSlot(),
    stream = false,
    onEvent,
  } = input;

  const gate = evaluatePlaceOrderGate(
    history,
    userMessage,
    activeConfirmation,
    confirmAction,
  );

  const primaryModel = getLanguageModel();
  const fallbackModel = getFallbackLanguageModel(primaryModel.provider);
  const systemPrompt =
    buildGenieSystemPrompt(user, preferences, timeSlot, cartSummary) +
    buildGateAddendum(gate, activeConfirmation);
  const messages = buildConversationMessages(history, userMessage);

  const mcpClient = await createMCPClient({
    transport: {
      type: "http",
      url: mcpUrl,
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  const toolCalls: ToolCallTrace[] = [];
  let previewData: Record<string, unknown> | null = null;
  let orderPlacedData: Record<string, unknown> | null = null;
  let callCounter = 0;
  let emittedText = false;
  let ranMutatingTool = false;

  try {
    const rawTools = await mcpClient.tools();
    const wrappedTools: ToolSet = {};

    for (const [toolName, rawTool] of Object.entries(rawTools)) {
      // Strictly omit `place_order` from the tool set when disallowed by turn gate.
      if (toolName === "place_order" && !gate.allowPlaceOrder) {
        continue;
      }

      const originalExecute = rawTool.execute;
      if (!originalExecute) {
        wrappedTools[toolName] = rawTool as ToolSet[string];
        continue;
      }

      wrappedTools[toolName] = {
        ...rawTool,
        execute: async (rawArgs: unknown, options: unknown) => {
          const callId = `tc_${++callCounter}_${Date.now()}`;
          let effectiveArgs = rawArgs;

          // Defense-in-depth: never let the model override high_value_confirmed to true
          // unless the server-side turn gate explicitly granted it.
          if (toolName === "place_order" && rawArgs && typeof rawArgs === "object") {
            const argsObj = rawArgs as Record<string, unknown>;
            effectiveArgs = {
              ...argsObj,
              high_value_confirmed: gate.allowHighValueConfirm === true,
            };
          }

          if (MUTATING_TOOLS.has(toolName)) {
            ranMutatingTool = true;
          }

          await onEvent?.({
            type: "tool_start",
            id: callId,
            toolName,
            args: effectiveArgs,
          });

          const toolStart = Date.now();
          try {
            const rawResult = await originalExecute(
              effectiveArgs as never,
              options as never,
            );
            const latencyMs = Date.now() - toolStart;
            const { data, isError, errorCode } = unwrapMcpResult(rawResult);
            const guardrailBlocked =
              isError && Boolean(errorCode && GUARDRAIL_ERROR_CODES.has(errorCode));
            const summary = summarizeToolResult(toolName, data, isError, errorCode);

            const trace: ToolCallTrace = {
              id: callId,
              toolName,
              args: effectiveArgs,
              result: data,
              isError,
              guardrailBlocked,
              ...(errorCode ? { guardrailCode: errorCode } : {}),
              latencyMs,
              summary,
            };
            toolCalls.push(trace);
            await onEvent?.({ type: "tool_result", ...trace });

            if (!isError && data && typeof data === "object") {
              const rec = data as Record<string, unknown>;
              if (toolName === "preview_order") {
                previewData = rec;
                await onEvent?.({ type: "preview", data: rec });
              } else if (toolName === "place_order") {
                orderPlacedData = rec;
                await onEvent?.({ type: "order_placed", data: rec });
              }
            }

            return rawResult;
          } catch (err) {
            const latencyMs = Date.now() - toolStart;
            const errMsg = err instanceof Error ? err.message : String(err);
            const trace: ToolCallTrace = {
              id: callId,
              toolName,
              args: effectiveArgs,
              result: { code: "TOOL_EXECUTION_ERROR", message: errMsg },
              isError: true,
              guardrailBlocked: false,
              guardrailCode: "TOOL_EXECUTION_ERROR",
              latencyMs,
              summary: errMsg,
            };
            toolCalls.push(trace);
            await onEvent?.({ type: "tool_result", ...trace });
            throw err;
          }
        },
      } as ToolSet[string];
    }

    const llmStartedAt = Date.now();
    const {
      value: llmOutput,
      resolved: usedModel,
      fallbackUsed,
    } = await executeWithResilience({
      primary: primaryModel,
      fallback: fallbackModel,
      hasSideEffects: () => emittedText || ranMutatingTool,
      run: async (resolved) => {
        const abortSignal = AbortSignal.timeout(LLM_TURN_TIMEOUT_MS);
        let attemptText = "";

        if (stream) {
          const result = streamText({
            model: resolved.model,
            system: systemPrompt,
            messages,
            tools: wrappedTools,
            stopWhen: stepCountIs(10),
            temperature: 0.2,
            abortSignal,
          });

          for await (const delta of result.textStream) {
            if (delta) {
              emittedText = true;
              attemptText += delta;
              await onEvent?.({ type: "text", delta });
            }
          }

          const finalUsage = await result.totalUsage;
          return {
            text: attemptText,
            usage: extractUsageNumbers(finalUsage),
          };
        }

        const result = await generateText({
          model: resolved.model,
          system: systemPrompt,
          messages,
          tools: wrappedTools,
          stopWhen: stepCountIs(10),
          temperature: 0.2,
          abortSignal,
        });
        attemptText = result.text;
        const usage = extractUsageNumbers(result.totalUsage);
        if (attemptText) {
          emittedText = true;
          await onEvent?.({ type: "text", delta: attemptText });
        }
        return { text: attemptText, usage };
      },
    });
    const llmMs = Date.now() - llmStartedAt;

    const costUsd = estimateCostUsd(
      usedModel.provider,
      usedModel.modelId,
      llmOutput.usage.inputTokens,
      llmOutput.usage.outputTokens,
    );

    return {
      text: llmOutput.text,
      toolCalls,
      previewData,
      orderPlacedData,
      usage: llmOutput.usage,
      costUsd,
      latencyMs: Date.now() - startedAt,
      llmMs,
      fallbackUsed,
      provider: usedModel.provider,
      modelId: usedModel.modelId,
      gate,
    };
  } finally {
    try {
      await mcpClient.close();
    } catch {
      // Ignore transport close errors
    }
  }
}
