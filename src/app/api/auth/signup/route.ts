import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { handleApiError } from "@/lib/api-error";
import {
  hashPassword,
  mintApiToken,
  normalizeAllergenList,
  setSessionCookie,
  toAuthUser,
} from "@/lib/auth";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import { CITY_CENTROIDS } from "@/lib/eta";
import {
  applyRateLimitHeaders,
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";
import { signupInputSchema, TwiggyError } from "@/lib/types";

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === "23505" || e.cause?.code === "23505";
}

export async function POST(req: Request) {
  try {
    assertSameOriginForCookieAuth(req);
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`auth:signup:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      const res = NextResponse.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many signup attempts. Please retry shortly.",
          },
        },
        { status: 429 },
      );
      applyRateLimitHeaders(res.headers, rl);
      return res;
    }

    const body = await req.json();
    const input = signupInputSchema.parse(body);
    const emailLower = input.email.toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailLower))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        {
          error: {
            code: "EMAIL_TAKEN",
            message: "An account with this email already exists.",
          },
        },
        { status: 409 },
      );
    }

    const centroid = CITY_CENTROIDS[input.city];
    const userId = `usr_${crypto.randomUUID()}`;
    const passwordHash = await hashPassword(input.password);

    let created: typeof users.$inferSelect;
    try {
      const [inserted] = await db
        .insert(users)
        .values({
          id: userId,
          email: emailLower,
          passwordHash,
          name: input.name,
          address: input.address ?? centroid.defaultAddress,
          city: input.city,
          lat: input.lat ?? centroid.lat,
          lng: input.lng ?? centroid.lng,
          diet: input.diet,
          allergens: normalizeAllergenList(input.allergens),
          defaultBudget: input.defaultBudget,
          isEvalUser: false,
        })
        .returning();
      created = inserted;
    } catch (insertErr) {
      if (isPgUniqueViolation(insertErr)) {
        return NextResponse.json(
          {
            error: {
              code: "EMAIL_TAKEN",
              message: "An account with this email already exists.",
            },
          },
          { status: 409 },
        );
      }
      throw insertErr;
    }

    const { token, expiresAt } = await mintApiToken(userId, "web-session", 30, "web");
    const res = NextResponse.json(
      { user: toAuthUser(created), token },
      { status: 201 },
    );
    applyRateLimitHeaders(res.headers, rl);
    setSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    if (err instanceof TwiggyError) {
      return handleApiError(err);
    }
    return handleApiError(err);
  }
}
