import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { addToCart } from "@/lib/commerce";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import { extractIdempotencyKey, withIdempotency } from "@/lib/idempotency";
import { addToCartInputSchema } from "@/lib/types";

export async function POST(req: Request) {
  try {
    assertSameOriginForCookieAuth(req);
    const user = await requireAuth(req);
    const body = await req.json();
    const input = addToCartInputSchema.parse(body);
    const idempotencyKey = extractIdempotencyKey(req);

    const result = await withIdempotency(
      user.id,
      idempotencyKey,
      "POST:/api/cart/items",
      async () => {
        const cart = await addToCart(user, input);
        return { status: 200, body: cart };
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
