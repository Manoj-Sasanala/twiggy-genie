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
import { extractBearerToken, mintApiToken, requireAuth } from "@/lib/auth";
import { getPastOrders, viewCart } from "@/lib/commerce";
import { TwiggyError } from "@/lib/types";

export const dynamic = "force-dynamic";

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
  try {
    const user = await requireAuth(req);
    const body = chatRequestSchema.parse(await req.json());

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

    // Reuse caller's Bearer token if provided, otherwise mint a short-lived MCP token.
    const callerBearer = extractBearerToken(req);
    const bearerToken =
      callerBearer ??
      (await mintApiToken(user.id, "genie-chat-turn", 1)).token;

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

    const mcpUrl = resolveMcpUrl(req);
    const finalThreadId = threadId;
    const encoder = new TextEncoder();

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
          send({ type: "error", message, code });
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
