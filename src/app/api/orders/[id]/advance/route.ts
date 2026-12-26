import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { advanceOrderDemo } from "@/lib/commerce";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const order = await advanceOrderDemo(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleApiError(err);
  }
}
