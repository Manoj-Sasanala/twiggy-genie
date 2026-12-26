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
import { loginInputSchema, TwiggyError } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = loginInputSchema.parse(body);
    const emailLower = input.email.toLowerCase();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, emailLower))
      .limit(1);

    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new TwiggyError(
        "UNAUTHORIZED",
        401,
        "Invalid email or password.",
      );
    }

    const { token, expiresAt } = await mintApiToken(user.id, "web-session", 30);
    const res = NextResponse.json({ user: toAuthUser(user), token });
    setSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
