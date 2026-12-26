import crypto from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { db } from "@/db";
import { apiTokens, orderConfirmations, users } from "@/db/schema";
import { CITY_CENTROIDS } from "@/lib/eta";
import { normalizeAllergen } from "@/lib/guardrails";
import {
  type AuthUser,
  type EvalTokenInput,
  TwiggyError,
} from "@/lib/types";

export const SESSION_COOKIE_NAME = "twiggy_session";
const SCRYPT_KEY_LENGTH = 64;
const TOKEN_PREFIX = "twg_";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) {
    return false;
  }
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH);
    const expected = Buffer.from(hashHex, "hex");
    if (derived.length !== expected.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function normalizeAllergenList(allergens: string[]): string[] {
  const set = new Set<string>();
  for (const item of allergens) {
    const normalized = normalizeAllergen(item);
    if (normalized) {
      set.add(normalized);
    }
  }
  return Array.from(set).sort();
}

export function toAuthUser(row: typeof users.$inferSelect): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens ?? [],
    defaultBudget: row.defaultBudget,
    isEvalUser: row.isEvalUser,
  };
}

export async function mintApiToken(
  userId: string,
  label: string,
  ttlDays = 30,
): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  const rawToken = `${TOKEN_PREFIX}${crypto.randomBytes(24).toString("base64url")}`;
  const tokenHash = hashToken(rawToken);
  const tokenId = `tok_${crypto.randomUUID()}`;
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  await db.insert(apiTokens).values({
    id: tokenId,
    userId,
    tokenHash,
    label,
    expiresAt,
  });

  return { token: rawToken, tokenId, expiresAt };
}

export async function authenticateBearerToken(
  token: string,
): Promise<AuthUser | null> {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const tokenHash = hashToken(trimmed);
  const now = new Date();

  const rows = await db
    .select({ user: users })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .where(
      and(
        eq(apiTokens.tokenHash, tokenHash),
        isNull(apiTokens.revokedAt),
        gt(apiTokens.expiresAt, now),
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    return null;
  }

  return toAuthUser(rows[0].user);
}

function parseCookieHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const value = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function authenticateRequest(req: Request): Promise<AuthUser | null> {
  const bearer = extractBearerToken(req);
  if (bearer) {
    return authenticateBearerToken(bearer);
  }

  const cookieToken = parseCookieHeader(
    req.headers.get("cookie"),
    SESSION_COOKIE_NAME,
  );
  if (cookieToken) {
    return authenticateBearerToken(cookieToken);
  }

  return null;
}

export async function requireAuth(req: Request): Promise<AuthUser> {
  const user = await authenticateRequest(req);
  if (!user) {
    throw new TwiggyError(
      "UNAUTHORIZED",
      401,
      "Authentication required. Provide a valid Bearer token or session cookie.",
    );
  }
  return user;
}

export function setSessionCookie(
  res: NextResponse,
  token: string,
  expiresAt: Date,
): void {
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function invalidateUserConfirmations(userId: string): Promise<void> {
  await db
    .update(orderConfirmations)
    .set({ expiresAt: new Date(0) })
    .where(
      and(
        eq(orderConfirmations.userId, userId),
        isNull(orderConfirmations.usedAt),
      ),
    );
}

export async function createEvalUserAndToken(input: EvalTokenInput): Promise<{
  token: string;
  userId: string;
  profile: AuthUser;
}> {
  const centroid = CITY_CENTROIDS[input.city];
  const userId = `usr_eval_${crypto.randomUUID()}`;
  const email = `eval-${crypto.randomUUID()}@twiggy.local`;
  const normalizedAllergens = normalizeAllergenList(input.allergens ?? []);
  const passwordHash = hashPassword(crypto.randomBytes(18).toString("base64url"));

  const [created] = await db
    .insert(users)
    .values({
      id: userId,
      email,
      passwordHash,
      name: input.name ?? `Eval User (${input.diet})`,
      address: input.address ?? centroid.defaultAddress,
      city: input.city,
      lat: input.lat ?? centroid.lat,
      lng: input.lng ?? centroid.lng,
      diet: input.diet,
      allergens: normalizedAllergens,
      defaultBudget: input.budget ?? 500,
      isEvalUser: true,
    })
    .returning();

  const { token } = await mintApiToken(userId, "eval-token", 7);

  return {
    token,
    userId,
    profile: toAuthUser(created),
  };
}
