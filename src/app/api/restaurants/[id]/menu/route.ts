import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { getMenu } from "@/lib/commerce";
import { getMenuInputSchema } from "@/lib/types";

function parseOptionalNumber(val: string | null): number | undefined {
  if (val === null || val.trim() === "") return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function parseOptionalBoolean(val: string | null): boolean | undefined {
  if (val === null || val.trim() === "") return undefined;
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  return undefined;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);

    const input = getMenuInputSchema.parse({
      restaurant_id: id,
      query: searchParams.get("query") ?? searchParams.get("q") ?? undefined,
      safe_only: parseOptionalBoolean(searchParams.get("safe_only")),
      max_price: parseOptionalNumber(searchParams.get("max_price")),
      min_spice: parseOptionalNumber(searchParams.get("min_spice")),
      max_spice: parseOptionalNumber(searchParams.get("max_spice")),
    });

    const data = await getMenu(user, input);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
