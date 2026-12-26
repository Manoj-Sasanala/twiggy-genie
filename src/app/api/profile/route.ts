import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { handleApiError } from "@/lib/api-error";
import {
  invalidateUserConfirmations,
  normalizeAllergenList,
  requireAuth,
  toAuthUser,
} from "@/lib/auth";
import { CITY_CENTROIDS } from "@/lib/eta";
import { updateProfileInputSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    return NextResponse.json({ profile: user });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAuth(req);
    const body = await req.json();
    const input = updateProfileInputSchema.parse(body);

    const updates: Partial<typeof users.$inferInsert> = {};
    let shouldInvalidateConfirmations = false;

    if (input.name !== undefined) updates.name = input.name;
    if (input.defaultBudget !== undefined) {
      updates.defaultBudget = input.defaultBudget;
    }

    if (input.city !== undefined && input.city !== user.city) {
      const centroid = CITY_CENTROIDS[input.city];
      updates.city = input.city;
      updates.lat = input.lat ?? centroid.lat;
      updates.lng = input.lng ?? centroid.lng;
      if (input.address === undefined) {
        updates.address = centroid.defaultAddress;
      }
      shouldInvalidateConfirmations = true;
    } else {
      if (input.lat !== undefined) updates.lat = input.lat;
      if (input.lng !== undefined) updates.lng = input.lng;
    }

    if (input.address !== undefined) {
      updates.address = input.address;
      shouldInvalidateConfirmations = true;
    }

    if (input.diet !== undefined) {
      updates.diet = input.diet;
      shouldInvalidateConfirmations = true;
    }

    if (input.allergens !== undefined) {
      updates.allergens = normalizeAllergenList(input.allergens);
      shouldInvalidateConfirmations = true;
    }

    const [updated] =
      Object.keys(updates).length > 0
        ? await db
            .update(users)
            .set(updates)
            .where(eq(users.id, user.id))
            .returning()
        : await db.select().from(users).where(eq(users.id, user.id)).limit(1);

    if (shouldInvalidateConfirmations) {
      await invalidateUserConfirmations(user.id);
    }

    return NextResponse.json({ profile: toAuthUser(updated) });
  } catch (err) {
    return handleApiError(err);
  }
}
