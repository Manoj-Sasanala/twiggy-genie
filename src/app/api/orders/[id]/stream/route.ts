import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";

export const dynamic = "force-dynamic";

const POLL_INTERVAL_MS = 2000;
const MAX_STREAM_DURATION_MS = 50_000;

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;

    // Validate ownership & existence before starting the stream.
    const initialOrder = await trackOrder(user, id);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const startedAt = Date.now();
        let lastKey = `${initialOrder.status}:${initialOrder.events.length}`;

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (timer) clearTimeout(timer);
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        const emit = (payload: unknown) => {
          if (closed) return;
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
          );
        };

        emit(initialOrder);

        if (
          initialOrder.status === "DELIVERED" ||
          initialOrder.status === "CANCELLED"
        ) {
          cleanup();
          return;
        }

        const tick = async () => {
          if (closed || req.signal.aborted) {
            cleanup();
            return;
          }

          if (Date.now() - startedAt >= MAX_STREAM_DURATION_MS) {
            cleanup();
            return;
          }

          try {
            const latest = await trackOrder(user, id);
            const key = `${latest.status}:${latest.events.length}`;
            if (key !== lastKey) {
              lastKey = key;
              emit(latest);
            }
            if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
              cleanup();
              return;
            }
          } catch {
            cleanup();
            return;
          }

          if (!closed) {
            timer = setTimeout(tick, POLL_INTERVAL_MS);
          }
        };

        req.signal.addEventListener("abort", cleanup, { once: true });
        timer = setTimeout(tick, POLL_INTERVAL_MS);
      },
    });

    return new Response(stream, {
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
