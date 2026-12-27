import crypto from "node:crypto";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  chatMessages,
  chatThreads,
  orderConfirmations,
} from "@/db/schema";
import { runGenieTurn } from "@/lib/agent/run-turn";
import type {
  ActiveConfirmation,
  TurnMessage,
  TurnToolCall,
} from "@/lib/agent/turn-gate";
import { handleApiError } from "@/lib/api-error";
import {
  extractBearerToken,
  mintScopedToken,
  requireAuth,
  revokeTokenByRawValue,
} from "@/lib/auth";
import { getPastOrders, viewCart } from "@/lib/commerce";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import { createServerTimingHeader, logEvent } from "@/lib/logger";
import { applyRateLimitHeaders, checkRateLimit } from "@/lib/rate-limit";
import { TwiggyError } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const INTERNAL_CHAT_TOKEN_TTL_MS = 5 * 60_000;
const CHAT_RATE_LIMIT = 25;
const CHAT_RATE_WINDOW_MS = 60_000;

const chatRequestSchema = z.object({
  threadId: z.string().trim().min(1).max(120).optional(),
  message: z.string().trim().min(1).max(2000),
  confirmAction: z
    .object({
      confirmationId: z.string().trim().min(1).max(120),
      highValueAck: z.boolean().optional(),
    })
    .optional(),
});

function resolveMcpUrl(req: Request): string {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) {
    return `${configured.replace(/\/+$/, "")}/mcp`;
  }
  const url = new URL(req.url);
  return `${url.origin}/mcp`;
}

function deriveThreadTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 50) return cleaned;
  return `${cleaned.slice(0, 47)}...`;
}

export async function POST(req: Request) {
  const reqStartedAt = Date.now();
  const requestId =
    req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  let mintedInternalToken: string | null = null;
  let tokenRevoked = false;

  const revokeMintedTokenOnce = async () => {
    if (!mintedInternalToken || tokenRevoked) return;
    tokenRevoked = true;
    const raw = mintedInternalToken;
    mintedInternalToken = null;
    try {
      await revokeTokenByRawValue(raw);
    } catch (revokeErr) {
      logEvent("warn", "chat.internal_token_revoke_failed", {
        requestId,
        error: revokeErr instanceof Error ? revokeErr.message : String(revokeErr),
      });
    }
  };

  try {
    assertSameOriginForCookieAuth(req);

    const authStartedAt = Date.now();
    const user = await requireAuth(req);
    const authMs = Date.now() - authStartedAt;

    const rateResult = await checkRateLimit(
      `chat:${user.id}`,
      CHAT_RATE_LIMIT,
      CHAT_RATE_WINDOW_MS,
    );
    if (!rateResult.allowed) {
      const headers = new Headers({
        "Content-Type": "application/json",
        "x-request-id": requestId,
        "Server-Timing": createServerTimingHeader([{ name: "auth", durMs: authMs }]),
      });
      applyRateLimitHeaders(headers, rateResult);
      logEvent("warn", "chat.rate_limited", {
        requestId,
        userId: user.id,
        retryAfterSec: rateResult.retryAfterSec,
      });
      return new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "Too many chat requests. Please wait a moment and try again.",
          },
        }),
        { status: 429, headers },
      );
    }

    const body = chatRequestSchema.parse(await req.json());
    const ctxStartedAt = Date.now();

    // Owner-scoped thread lookup or creation.
    let threadId = body.threadId;
    if (threadId) {
      const existing = await db
        .select()
        .from(chatThreads)
        .where(
          and(eq(chatThreads.id, threadId), eq(chatThreads.userId, user.id)),
        )
        .limit(1);
      if (existing.length === 0) {
        throw new TwiggyError("NOT_FOUND", 404, "Chat thread not found.");
      }
    } else {
      threadId = `thr_${crypto.randomUUID()}`;
      await db.insert(chatThreads).values({
        id: threadId,
        userId: user.id,
        title: deriveThreadTitle(body.message),
      });
    }

    // Load prior thread history before inserting the current user message.
    const priorRows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.threadId, threadId))
      .orderBy(asc(chatMessages.createdAt));

    const history: TurnMessage[] = priorRows.map((row) => ({
      role: row.role,
      content: row.content,
      toolCalls: Array.isArray(row.toolCalls)
        ? (row.toolCalls as TurnToolCall[])
        : [],
    }));

    // Persist user message immediately.
    const userMsgId = `msg_${crypto.randomUUID()}`;
    await db.insert(chatMessages).values({
      id: userMsgId,
      threadId,
      role: "user",
      content: body.message,
      toolCalls: [],
    });

    // Determine active unexpired, unused confirmation for turn-gate.
    const now = new Date();
    let activeConfirmation: ActiveConfirmation | null = null;
    if (body.confirmAction?.confirmationId) {
      const rows = await db
        .select()
        .from(orderConfirmations)
        .where(
          and(
            eq(orderConfirmations.id, body.confirmAction.confirmationId),
            eq(orderConfirmations.userId, user.id),
          ),
        )
        .limit(1);
      if (rows.length > 0) {
        const c = rows[0];
        activeConfirmation = {
          id: c.id,
          totalAmount: c.totalAmount,
          requiresHighValueConfirm: c.requiresHighValueConfirm,
          expiresAt: c.expiresAt,
          usedAt: c.usedAt,
        };
      }
    } else {
      const rows = await db
        .select()
        .from(orderConfirmations)
        .where(
          and(
            eq(orderConfirmations.userId, user.id),
            isNull(orderConfirmations.usedAt),
            gt(orderConfirmations.expiresAt, now),
          ),
        )
        .orderBy(desc(orderConfirmations.createdAt))
        .limit(1);
      if (rows.length > 0) {
        const c = rows[0];
        activeConfirmation = {
          id: c.id,
          totalAmount: c.totalAmount,
          requiresHighValueConfirm: c.requiresHighValueConfirm,
          expiresAt: c.expiresAt,
          usedAt: c.usedAt,
        };
      }
    }

    // Reuse caller's Bearer token if provided; otherwise mint a 5-minute internal
    // MCP token and ALWAYS revoke it when this turn completes/errors/aborts.
    const callerBearer = extractBearerToken(req);
    let bearerToken: string;
    if (callerBearer) {
      bearerToken = callerBearer;
    } else {
      const minted = await mintScopedToken(
        user.id,
        "genie-chat-turn",
        INTERNAL_CHAT_TOKEN_TTL_MS,
        "internal",
      );
      mintedInternalToken = minted.token;
      bearerToken = minted.token;
    }

    // Gather live cart summary & G2 past-order preferences for prompt context.
    const [cartData, pastData] = await Promise.all([
      viewCart(user).catch(() => null),
      getPastOrders(user, 10).catch(() => null),
    ]);

    const cartSummary = cartData
      ? {
          restaurantId: cartData.restaurant?.id ?? null,
          restaurantName: cartData.restaurant?.name ?? null,
          itemCount: cartData.items.reduce((sum, i) => sum + i.quantity, 0),
          subtotal: cartData.subtotal,
          total: cartData.total,
          items: cartData.items.map((i) => ({
            dishId: i.dish_id,
            name: i.name,
            quantity: i.quantity,
            unitPrice: i.unit_price,
          })),
        }
      : null;

    const preferences = pastData
      ? {
          totalOrders: pastData.orders.length,
          favoriteRestaurantId: pastData.preferences.top_restaurant?.id ?? null,
          favoriteRestaurantName:
            pastData.preferences.top_restaurant?.name ?? null,
          topDishes: pastData.preferences.top_dishes.map((d) => ({
            dishId: d.dish_id,
            name: d.name,
            count: d.count,
          })),
          averageSpend: pastData.preferences.average_spend,
          typicalSpiceLevel: pastData.preferences.typical_spice_level,
        }
      : null;

    const ctxMs = Date.now() - ctxStartedAt;
    const mcpUrl = resolveMcpUrl(req);
    const finalThreadId = threadId;
    const encoder = new TextEncoder();

    const responseHeaders = new Headers({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "x-request-id": requestId,
      "Server-Timing": createServerTimingHeader([
        { name: "auth", durMs: authMs },
        { name: "ctx", durMs: ctxMs },
      ]),
    });
    applyRateLimitHeaders(responseHeaders, rateResult);

    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: Record<string, unknown>) => {
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
            );
          } catch {
            // Stream already closed by client
          }
        };

        const onAbort = () => {
          void revokeMintedTokenOnce();
        };
        req.signal.addEventListener("abort", onAbort, { once: true });

        send({ type: "thread", threadId: finalThreadId });

        try {
          const result = await runGenieTurn({
            user,
            bearerToken,
            mcpUrl,
            history,
            userMessage: body.message,
            confirmAction: body.confirmAction ?? null,
            activeConfirmation,
            preferences,
            cartSummary,
            stream: true,
            onEvent: (event) => {
              send(event as unknown as Record<string, unknown>);
            },
          });

          const assistantMsgId = `msg_${crypto.randomUUID()}`;
          await db.insert(chatMessages).values({
            id: assistantMsgId,
            threadId: finalThreadId,
            role: "assistant",
            content: result.text,
            toolCalls: result.toolCalls,
          });

          await db
            .update(chatThreads)
            .set({ updatedAt: new Date() })
            .where(eq(chatThreads.id, finalThreadId));

          logEvent("info", "chat.turn_completed", {
            requestId,
            userId: user.id,
            threadId: finalThreadId,
            provider: result.provider,
            modelId: result.modelId,
            fallbackUsed: result.fallbackUsed,
            llmMs: result.llmMs,
            turnMs: result.latencyMs,
            totalMs: Date.now() - reqStartedAt,
            toolCount: result.toolCalls.length,
            costUsd: result.costUsd,
          });

          send({
            type: "done",
            messageId: assistantMsgId,
            threadId: finalThreadId,
            text: result.text,
            toolCalls: result.toolCalls,
            usage: result.usage,
            costUsd: result.costUsd,
            latencyMs: result.latencyMs,
            gate: result.gate,
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Failed to run Genie turn.";
          const code =
            err instanceof TwiggyError ? err.code : "AGENT_TURN_ERROR";
          logEvent("error", "chat.turn_failed", {
            requestId,
            userId: user.id,
            threadId: finalThreadId,
            code,
            error: message,
            totalMs: Date.now() - reqStartedAt,
          });
          send({ type: "error", message, code });
        } finally {
          req.signal.removeEventListener("abort", onAbort);
          await revokeMintedTokenOnce();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }
      },
      cancel() {
        void revokeMintedTokenOnce();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: responseHeaders,
    });
  } catch (err) {
    await revokeMintedTokenOnce();
    const res = handleApiError(err);
    res.headers.set("x-request-id", requestId);
    return res;
  }
}
