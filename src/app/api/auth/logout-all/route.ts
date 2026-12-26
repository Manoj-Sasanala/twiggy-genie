import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import {
  clearSessionCookie,
  requireAuth,
  revokeAllUserTokens,
} from "@/lib/auth";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";

export async function POST(req: Request) {
  try {
    assertSameOriginForCookieAuth(req);
    const user = await requireAuth(req);
    await revokeAllUserTokens(user.id);

    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
