import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { mintApiToken, requireAuth } from "@/lib/auth";

const createTokenSchema = z
  .object({
    label: z.string().trim().min(1).max(80).default("mcp-personal"),
    ttlDays: z.number().int().min(1).max(365).default(30),
  })
  .default({ label: "mcp-personal", ttlDays: 30 });

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req);
    let body: unknown = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      body = {};
    }
    const input = createTokenSchema.parse(body);
    const { token, tokenId, expiresAt } = await mintApiToken(
      user.id,
      input.label,
      input.ttlDays,
    );

    return NextResponse.json({
      token,
      tokenId,
      label: input.label,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
