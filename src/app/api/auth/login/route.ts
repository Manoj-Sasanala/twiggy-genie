import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { handleApiError } from "@/lib/api-error";
import {
  mintApiToken,
  setSessionCookie,
  toAuthUser,
  verifyPassword,
} from "@/lib/auth";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import {
  applyRateLimitHeaders,
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";
import { loginInputSchema, TwiggyError } from "@/lib/types";

export async function POST(req: Request) {
  try {
    assertSameOriginForCookieAuth(req);
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`auth:login:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      const res = NextResponse.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many login attempts. Please retry shortly.",
          },
        },
        { status: 429 },
      );
      applyRateLimitHeaders(res.headers, rl);
      return res;
    }

    const body = await req.json();
    const input = loginInputSchema.parse(body);
    const emailLower = input.email.toLowerCase();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, emailLower))
      .limit(1);

    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new TwiggyError(
        "UNAUTHORIZED",
        401,
        "Invalid email or password.",
      );
    }

    const { token, expiresAt } = await mintApiToken(user.id, "web-session", 30, "web");
    const res = NextResponse.json({ user: toAuthUser(user), token });
    applyRateLimitHeaders(res.headers, rl);
    setSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
