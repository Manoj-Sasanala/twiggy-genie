import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { updateCartItem } from "@/lib/commerce";

const patchQuantitySchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { dishId } = await context.params;
    const body = await req.json();
    const { quantity } = patchQuantitySchema.parse(body);
    const cart = await updateCartItem(user, { dish_id: dishId, quantity });
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { dishId } = await context.params;
    const cart = await updateCartItem(user, { dish_id: dishId, quantity: 0 });
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}
