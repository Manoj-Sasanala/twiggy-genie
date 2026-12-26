import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { requireAuth } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
import { searchRestaurantsInputSchema } from "@/lib/types";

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

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const { searchParams } = new URL(req.url);

    const excludeAllergensRaw = searchParams.get("exclude_allergens");
    const excludeAllergens = excludeAllergensRaw
      ? excludeAllergensRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const input = searchRestaurantsInputSchema.parse({
      query: searchParams.get("query") ?? searchParams.get("q") ?? undefined,
      city: searchParams.get("city") ?? undefined,
      cuisine: searchParams.get("cuisine") ?? undefined,
      veg_only: parseOptionalBoolean(searchParams.get("veg_only")),
      max_price: parseOptionalNumber(searchParams.get("max_price")),
      min_rating: parseOptionalNumber(searchParams.get("min_rating")),
      max_eta_minutes: parseOptionalNumber(searchParams.get("max_eta_minutes")),
      min_spice: parseOptionalNumber(searchParams.get("min_spice")),
      max_spice: parseOptionalNumber(searchParams.get("max_spice")),
      exclude_allergens: excludeAllergens,
      open_only: parseOptionalBoolean(searchParams.get("open_only")),
      limit: parseOptionalNumber(searchParams.get("limit")) ?? 10,
    });

    const data = await searchRestaurants(user, input);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
