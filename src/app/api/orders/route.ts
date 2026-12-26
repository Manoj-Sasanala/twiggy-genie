import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { getPastOrders, placeOrder } from "@/lib/commerce";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import { extractIdempotencyKey, withIdempotency } from "@/lib/idempotency";
import { placeOrderInputSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const { searchParams } = new URL(req.url);
    const rawLimit = Number(searchParams.get("limit") ?? 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.round(rawLimit), 1), 50)
      : 10;
    const data = await getPastOrders(user, limit);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOriginForCookieAuth(req);
    const user = await requireAuth(req);
    const body = await req.json();
    const input = placeOrderInputSchema.parse(body);
    const idempotencyKey = extractIdempotencyKey(req);

    const result = await withIdempotency(
      user.id,
      idempotencyKey,
      "POST:/api/orders",
      async () => {
        const order = await placeOrder(user, input);
        return { status: 201, body: order };
      },
    );

    const res = NextResponse.json(result.body, { status: result.status });
    if (result.replayed) {
      res.headers.set("X-Idempotency-Replayed", "true");
    }
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
