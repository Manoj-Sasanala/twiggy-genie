import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { listUserTokens, requireAuth, revokeTokenById } from "@/lib/auth";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import { TwiggyError } from "@/lib/types";

const deleteTokenSchema = z.object({
  tokenId: z.string().trim().min(1).max(120),
});

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const tokens = await listUserTokens(user.id);
    return NextResponse.json({ tokens });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    assertSameOriginForCookieAuth(req);
    const user = await requireAuth(req);
    const body = await req.json();
    const { tokenId } = deleteTokenSchema.parse(body);

    const revoked = await revokeTokenById(user.id, tokenId);
    if (!revoked) {
      throw new TwiggyError(
        "NOT_FOUND",
        404,
        "Token not found or already revoked.",
      );
    }

    return NextResponse.json({ ok: true, tokenId });
  } catch (err) {
    return handleApiError(err);
  }
}
