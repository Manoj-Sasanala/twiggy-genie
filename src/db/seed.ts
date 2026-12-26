import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { closeDbPool, db } from "./index";
import { dishes, restaurants } from "./schema";
import type { City, VegType } from "@/lib/types";

interface RawRestaurant {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function loadJsonFile<T>(filename: string): T {
  const filePath = path.resolve(
    process.cwd(),
    "data",
    "twiggy_genie_v1",
    filename,
  );
  const content = fs.readFileSync(filePath, "utf-8");
  return JSON.parse(content) as T;
}

async function seed() {
  const rawRestaurants = loadJsonFile<RawRestaurant[]>("restaurants.json");
  const rawDishes = loadJsonFile<RawDish[]>("dishes.json");

  console.log(
    `Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes...`,
  );

  await db
    .insert(restaurants)
    .values(
      rawRestaurants.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rawDescription: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      })),
    )
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisine: sql`excluded.cuisine`,
        rawDescription: sql`excluded.raw_description`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });

  const BATCH_SIZE = 250;
  for (let i = 0; i < rawDishes.length; i += BATCH_SIZE) {
    const batch = rawDishes.slice(i, i + BATCH_SIZE);
    await db
      .insert(dishes)
      .values(
        batch.map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        })),
      )
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  const [{ restaurantCount }] = await db
    .select({ restaurantCount: sql<number>`count(*)::int` })
    .from(restaurants);
  const [{ dishCount }] = await db
    .select({ dishCount: sql<number>`count(*)::int` })
    .from(dishes);

  console.log(
    `Seed complete: ${restaurantCount} restaurants, ${dishCount} dishes.`,
  );
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
