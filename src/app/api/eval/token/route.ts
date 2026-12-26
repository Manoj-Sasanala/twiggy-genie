import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { createEvalUserAndToken } from "@/lib/auth";
import {
  applyRateLimitHeaders,
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";
import { evalTokenInputSchema } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rawLimit = Number(process.env.EVAL_RATE_LIMIT_PER_MIN ?? 60);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 60;
    const rl = await checkRateLimit(`eval:token:${ip}`, limit, 60_000);

    if (!rl.allowed) {
      const res = NextResponse.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many eval token requests. Please retry shortly.",
          },
        },
        { status: 429 },
      );
      applyRateLimitHeaders(res.headers, rl);
      return res;
    }

    const body = await req.json();
    const input = evalTokenInputSchema.parse(body);
    const result = await createEvalUserAndToken(input);

    const res = NextResponse.json({
      token: result.token,
      userId: result.userId,
      profile: result.profile,
    });
    applyRateLimitHeaders(res.headers, rl);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
