import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { getOrderStatusSnapshot, trackOrder } from "@/lib/commerce";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 5000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_STREAM_DURATION_MS = 50_000;

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const lastEventId = req.headers.get("last-event-id")?.trim() ?? "";

    // Validate ownership & existence before starting the stream.
    const initialOrder = await trackOrder(user, id);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
        const startedAt = Date.now();
        let lastKey = `${initialOrder.status}:${initialOrder.events.length}`;
        let lastChangeAt = Date.now();

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (timer) clearTimeout(timer);
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        const emitOrder = (order: typeof initialOrder) => {
          if (closed) return;
          const key = `${order.status}:${order.events.length}`;
          controller.enqueue(
            encoder.encode(
              `retry: 3000\nid: ${key}\nevent: order\ndata: ${JSON.stringify(order)}\n\n`,
            ),
          );
        };

        if (lastEventId !== lastKey) {
          emitOrder(initialOrder);
        } else {
          controller.enqueue(encoder.encode("retry: 3000\n\n"));
        }

        if (
          initialOrder.status === "DELIVERED" ||
          initialOrder.status === "CANCELLED"
        ) {
          cleanup();
          return;
        }

        heartbeatTimer = setInterval(() => {
          if (closed || req.signal.aborted) {
            cleanup();
            return;
          }
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {
            cleanup();
          }
        }, HEARTBEAT_INTERVAL_MS);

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
            const snap = await getOrderStatusSnapshot(user, id);
            if (snap.status !== snap.storedStatus) {
              const latest = await trackOrder(user, id);
              const key = `${latest.status}:${latest.events.length}`;
              if (key !== lastKey) {
                lastKey = key;
                lastChangeAt = Date.now();
                emitOrder(latest);
              }
              if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
                cleanup();
                return;
              }
            }
          } catch {
            cleanup();
            return;
          }

          if (!closed) {
            const unchangedMs = Date.now() - lastChangeAt;
            const nextDelay = unchangedMs > 20_000 ? SLOW_POLL_MS : FAST_POLL_MS;
            timer = setTimeout(tick, nextDelay);
          }
        };

        req.signal.addEventListener("abort", cleanup, { once: true });
        timer = setTimeout(tick, FAST_POLL_MS);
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
