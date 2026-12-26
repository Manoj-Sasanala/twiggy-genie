import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { addToCart } from "@/lib/commerce";
import { addToCartInputSchema } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req);
    const body = await req.json();
    const input = addToCartInputSchema.parse(body);
    const cart = await addToCart(user, input);
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}
