import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { createEvalUserAndToken } from "@/lib/auth";
import { evalTokenInputSchema, TwiggyError } from "@/lib/types";

const RATE_WINDOW_MS = 60_000;
const ipHits = new Map<string, number[]>();

function checkRateLimit(ip: string): void {
  const limit = Number(process.env.EVAL_RATE_LIMIT_PER_MIN ?? 60);
  if (!Number.isFinite(limit) || limit <= 0) return;

  const now = Date.now();
  const recent = (ipHits.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= limit) {
    throw new TwiggyError(
      "RATE_LIMITED",
      429,
      "Too many eval token requests. Please retry shortly.",
    );
  }
  recent.push(now);
  ipHits.set(ip, recent);
}

export async function POST(req: Request) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";
    checkRateLimit(ip);

    const body = await req.json();
    const input = evalTokenInputSchema.parse(body);
    const result = await createEvalUserAndToken(input);

    return NextResponse.json({
      token: result.token,
      userId: result.userId,
      profile: result.profile,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
