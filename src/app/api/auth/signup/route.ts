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
import { CITY_CENTROIDS } from "@/lib/eta";
import { signupInputSchema, TwiggyError } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = signupInputSchema.parse(body);
    const emailLower = input.email.toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailLower))
      .limit(1);

    if (existing.length > 0) {
      throw new TwiggyError(
        "VALIDATION_ERROR",
        409,
        "An account with this email already exists.",
      );
    }

    const centroid = CITY_CENTROIDS[input.city];
    const userId = `usr_${crypto.randomUUID()}`;
    const [created] = await db
      .insert(users)
      .values({
        id: userId,
        email: emailLower,
        passwordHash: hashPassword(input.password),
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

    const { token, expiresAt } = await mintApiToken(userId, "web-session", 30);
    const res = NextResponse.json(
      { user: toAuthUser(created), token },
      { status: 201 },
    );
    setSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
