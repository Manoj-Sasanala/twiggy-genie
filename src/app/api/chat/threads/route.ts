import { asc, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { chatMessages, chatThreads } from "@/db/schema";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const url = new URL(req.url);
    const requestedThreadId = url.searchParams.get("threadId")?.trim();

    const threads = await db
      .select()
      .from(chatThreads)
      .where(eq(chatThreads.userId, user.id))
      .orderBy(desc(chatThreads.updatedAt))
      .limit(25);

    let activeThreadId: string | null = null;
    if (requestedThreadId) {
      const owned = threads.find((t) => t.id === requestedThreadId);
      if (owned) {
        activeThreadId = owned.id;
      } else {
        return NextResponse.json(
          { error: { code: "NOT_FOUND", message: "Chat thread not found." } },
          { status: 404 },
        );
      }
    } else if (threads.length > 0) {
      activeThreadId = threads[0].id;
    }

    const messages = activeThreadId
      ? await db
          .select()
          .from(chatMessages)
          .where(eq(chatMessages.threadId, activeThreadId))
          .orderBy(asc(chatMessages.createdAt))
      : [];

    return NextResponse.json({
      threads: threads.map((t) => ({
        id: t.id,
        title: t.title,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
      activeThreadId,
      messages: messages.map((m) => ({
        id: m.id,
        threadId: m.threadId,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCalls ?? [],
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
