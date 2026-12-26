import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { clearCart, viewCart } from "@/lib/commerce";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const cart = await viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireAuth(req);
    const cart = await clearCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}
