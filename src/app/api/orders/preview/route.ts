import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { previewOrder } from "@/lib/commerce";
import { previewOrderInputSchema } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req);
    let body: unknown = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      body = {};
    }
    const input = previewOrderInputSchema.parse(body);
    const preview = await previewOrder(user, input);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
