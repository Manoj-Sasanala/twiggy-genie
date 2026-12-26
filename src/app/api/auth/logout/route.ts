import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { apiTokens } from "@/db/schema";
import { handleApiError } from "@/lib/api-error";
import {
  clearSessionCookie,
  extractBearerToken,
  hashToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

export async function POST(req: Request) {
  try {
    let rawToken = extractBearerToken(req);
    if (!rawToken) {
      const cookieHeader = req.headers.get("cookie") ?? "";
      for (const part of cookieHeader.split(";")) {
        const idx = part.indexOf("=");
        if (idx === -1) continue;
        if (part.slice(0, idx).trim() === SESSION_COOKIE_NAME) {
          rawToken = decodeURIComponent(part.slice(idx + 1).trim());
          break;
        }
      }
    }

    if (rawToken) {
      await db
        .update(apiTokens)
        .set({ revokedAt: new Date() })
        .where(eq(apiTokens.tokenHash, hashToken(rawToken)));
    }

    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
