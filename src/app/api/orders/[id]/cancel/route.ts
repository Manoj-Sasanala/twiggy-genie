import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { cancelOrder } from "@/lib/commerce";

const cancelBodySchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .default({});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    let body: unknown = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      body = {};
    }
    const { reason } = cancelBodySchema.parse(body);
    const order = await cancelOrder(user, id, reason);
    return NextResponse.json(order);
  } catch (err) {
    return handleApiError(err);
  }
}
