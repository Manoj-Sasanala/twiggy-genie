import crypto from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, gt, isNull, lt, or } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { db } from "@/db";
import {
  apiTokens,
  orderConfirmations,
  type TokenScope,
  users,
} from "@/db/schema";
import { CITY_CENTROIDS } from "@/lib/eta";
import { normalizeAllergen } from "@/lib/guardrails";
import {
  type AuthUser,
  type EvalTokenInput,
  TwiggyError,
} from "@/lib/types";

export const SESSION_COOKIE_NAME = "twiggy_session";
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_PARAMS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };
const TOKEN_PREFIX = "twg_";

const scryptAsync = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

const TOKEN_CACHE_TTL_MS = 10_000;
const TOKEN_CACHE_MAX = 500;
const LAST_USED_THROTTLE_MS = 60_000;

interface CachedAuthEntry {
  user: AuthUser;
  userId: string;
  tokenId: string;
  lastUsedAtMs: number;
  cachedAtMs: number;
}

const tokenAuthCache = new Map<string, CachedAuthEntry>();

function evictAuthCacheIfNeeded(): void {
  while (tokenAuthCache.size > TOKEN_CACHE_MAX) {
    const oldest = tokenAuthCache.keys().next().value;
    if (oldest === undefined) break;
    tokenAuthCache.delete(oldest);
  }
}

export function invalidateTokenCacheByHash(tokenHash: string): void {
  tokenAuthCache.delete(tokenHash);
}

export function invalidateTokenCacheForUser(userId: string): void {
  for (const [hash, entry] of tokenAuthCache.entries()) {
    if (entry.userId === userId) {
      tokenAuthCache.delete(hash);
    }
  }
}

export function invalidateTokenCacheByTokenId(tokenId: string): void {
  for (const [hash, entry] of tokenAuthCache.entries()) {
    if (entry.tokenId === tokenId) {
      tokenAuthCache.delete(hash);
    }
  }
}

export function clearTokenAuthCache(): void {
  tokenAuthCache.clear();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scryptAsync(
    password,
    salt,
    SCRYPT_KEY_LENGTH,
    SCRYPT_PARAMS,
  );
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) {
    return false;
  }
  try {
    const derived = await scryptAsync(
      password,
      salt,
      SCRYPT_KEY_LENGTH,
      SCRYPT_PARAMS,
    );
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

export async function mintScopedToken(
  userId: string,
  label: string,
  ttlMs: number,
  scope: TokenScope = "web",
): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  const rawToken = `${TOKEN_PREFIX}${crypto.randomBytes(24).toString("base64url")}`;
  const tokenHash = hashToken(rawToken);
  const tokenId = `tok_${crypto.randomUUID()}`;
  const expiresAt = new Date(Date.now() + Math.max(1_000, ttlMs));

  await db.insert(apiTokens).values({
    id: tokenId,
    userId,
    tokenHash,
    label,
    scope,
    expiresAt,
  });

  return { token: rawToken, tokenId, expiresAt };
}

export async function mintApiToken(
  userId: string,
  label: string,
  ttlDays = 30,
  scope: TokenScope = "web",
): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  return mintScopedToken(userId, label, ttlDays * 24 * 60 * 60 * 1000, scope);
}

export async function revokeTokenByRawValue(rawToken: string): Promise<void> {
  const trimmed = rawToken.trim();
  if (!trimmed) return;
  const tokenHash = hashToken(trimmed);
  invalidateTokenCacheByHash(tokenHash);
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)));
}

export async function revokeTokenById(
  userId: string,
  tokenId: string,
): Promise<boolean> {
  invalidateTokenCacheByTokenId(tokenId);
  const rows = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiTokens.id, tokenId),
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
      ),
    )
    .returning({ id: apiTokens.id });
  return rows.length > 0;
}

export async function revokeAllUserTokens(userId: string): Promise<void> {
  invalidateTokenCacheForUser(userId);
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
}

export interface MaskedTokenInfo {
  id: string;
  label: string;
  scope: TokenScope;
  prefix: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export async function listUserTokens(userId: string): Promise<MaskedTokenInfo[]> {
  const now = new Date();
  const rows = await db
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      scope: apiTokens.scope,
      tokenHash: apiTokens.tokenHash,
      lastUsedAt: apiTokens.lastUsedAt,
      expiresAt: apiTokens.expiresAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
        gt(apiTokens.expiresAt, now),
      ),
    )
    .orderBy(desc(apiTokens.createdAt));

  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    scope: r.scope,
    prefix: `twg_••••${r.tokenHash.slice(-6)}`,
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));
}

function touchLastUsedAsync(tokenId: string, tokenHash: string, now: Date): void {
  const cutoff = new Date(now.getTime() - LAST_USED_THROTTLE_MS);
  void db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(apiTokens.id, tokenId),
        or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, cutoff)),
      ),
    )
    .then(() => {
      const cached = tokenAuthCache.get(tokenHash);
      if (cached && cached.tokenId === tokenId) {
        cached.lastUsedAtMs = now.getTime();
      }
    })
    .catch(() => {
      // Best-effort telemetry update; never fail auth.
    });
}

export async function authenticateBearerToken(
  token: string,
  options?: { fresh?: boolean },
): Promise<AuthUser | null> {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const tokenHash = hashToken(trimmed);
  const nowMs = Date.now();

  if (!options?.fresh) {
    const cached = tokenAuthCache.get(tokenHash);
    if (cached && nowMs - cached.cachedAtMs < TOKEN_CACHE_TTL_MS) {
      // Refresh LRU position
      tokenAuthCache.delete(tokenHash);
      tokenAuthCache.set(tokenHash, cached);
      if (nowMs - cached.lastUsedAtMs > LAST_USED_THROTTLE_MS) {
        touchLastUsedAsync(cached.tokenId, tokenHash, new Date(nowMs));
      }
      return cached.user;
    }
  }

  const now = new Date(nowMs);
  const rows = await db
    .select({
      user: users,
      tokenId: apiTokens.id,
      lastUsedAt: apiTokens.lastUsedAt,
    })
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
    tokenAuthCache.delete(tokenHash);
    return null;
  }

  const authUser = toAuthUser(rows[0].user);
  const lastUsedAtMs = rows[0].lastUsedAt?.getTime() ?? 0;

  tokenAuthCache.set(tokenHash, {
    user: authUser,
    userId: authUser.id,
    tokenId: rows[0].tokenId,
    lastUsedAtMs,
    cachedAtMs: nowMs,
  });
  evictAuthCacheIfNeeded();

  if (nowMs - lastUsedAtMs > LAST_USED_THROTTLE_MS) {
    touchLastUsedAsync(rows[0].tokenId, tokenHash, now);
  }

  return authUser;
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
  invalidateTokenCacheForUser(userId);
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
  const passwordHash = await hashPassword(
    crypto.randomBytes(18).toString("base64url"),
  );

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

  const { token } = await mintApiToken(userId, "eval-token", 7, "eval");

  return {
    token,
    userId,
    profile: toAuthUser(created),
  };
}
