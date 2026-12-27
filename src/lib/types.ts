import { z } from "zod";

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
export type City = (typeof CITIES)[number];

export const DIETS = ["jain", "veg", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  "gluten",
  "tree_nut",
  "peanut",
  "soy",
  "dairy",
  "egg",
  "shellfish",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type TwiggyErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "RESTAURANT_CLOSED"
  | "DIET_VIOLATION"
  | "ALLERGEN_CONFLICT"
  | "CART_EMPTY"
  | "CART_RESTAURANT_CONFLICT"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_ALREADY_USED"
  | "CART_MODIFIED_AFTER_PREVIEW"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "CANNOT_CANCEL_IN_PROGRESS"
  | "ORDER_ALREADY_CANCELLED"
  | "ORDER_ALREADY_DELIVERED"
  | "INTERNAL_ERROR";

export class TwiggyError extends Error {
  public readonly code: TwiggyErrorCode;
  public readonly status: number;
  public readonly meta?: Record<string, unknown>;

  constructor(
    code: TwiggyErrorCode,
    status: number,
    message: string,
    meta?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "TwiggyError";
    this.code = code;
    this.status = status;
    this.meta = meta;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      ...(this.meta !== undefined ? { meta: this.meta } : {}),
    };
  }
}

const CITY_ALIASES: Readonly<Record<string, City>> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  blr: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  bom: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  ncr: "Delhi",
  hyderabad: "Hyderabad",
  hyd: "Hyderabad",
  pune: "Pune",
  poona: "Pune",
  chennai: "Chennai",
  madras: "Chennai",
};

const DIET_ALIASES: Readonly<Record<string, Diet>> = {
  jain: "jain",
  veg: "veg",
  vegetarian: "veg",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  egg: "eggetarian",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  non_veg: "nonveg",
  "non vegetarian": "nonveg",
  "non-vegetarian": "nonveg",
};

export function normalizeCityInput(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return CITY_ALIASES[key] ?? raw.trim();
}

export function normalizeDietInput(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return DIET_ALIASES[key] ?? raw.trim().toLowerCase();
}

function coercePositiveInt(raw: unknown): unknown {
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return raw;
}

export const citySchema = z.enum(CITIES);
export const flexibleCitySchema = z.preprocess(normalizeCityInput, citySchema);
export const dietSchema = z.enum(DIETS);
export const flexibleDietSchema = z.preprocess(normalizeDietInput, dietSchema);
export const vegTypeSchema = z.enum(VEG_TYPES);
export const orderStatusSchema = z.enum(ORDER_STATUSES);

// Dataset README claims 1-5, but 430 actual dishes have spice_level = 0.
export const spiceLevelSchema = z.number().int().min(0).max(5);

export const signupInputSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100),
  city: citySchema.default("Bengaluru"),
  address: z.string().trim().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietSchema.default("veg"),
  allergens: z.array(z.string().trim().min(1).max(50)).default([]),
  defaultBudget: z.number().int().positive().max(100000).default(500),
});
export type SignupInput = z.infer<typeof signupInputSchema>;

export const loginInputSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const evalTokenInputSchema = z.object({
  diet: flexibleDietSchema.default("veg"),
  allergens: z.array(z.string().trim().min(1).max(50)).default([]),
  city: flexibleCitySchema.default("Bengaluru"),
  budget: z
    .preprocess(coercePositiveInt, z.number().int().positive().max(100000))
    .default(500),
  address: z.string().trim().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  name: z.string().trim().min(1).max(100).optional(),
});
export type EvalTokenInput = z.infer<typeof evalTokenInputSchema>;

export const updateProfileInputSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  address: z.string().trim().min(3).max(300).optional(),
  city: flexibleCitySchema.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: flexibleDietSchema.optional(),
  allergens: z.array(z.string().trim().min(1).max(50)).optional(),
  defaultBudget: z
    .preprocess(coercePositiveInt, z.number().int().positive().max(100000))
    .optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileInputSchema>;

export const searchRestaurantsInputSchema = z.object({
  query: z.string().trim().max(120).optional(),
  city: flexibleCitySchema.optional(),
  cuisine: z.string().trim().max(60).optional(),
  veg_only: z.boolean().optional(),
  max_price: z.number().int().positive().max(100000).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().max(240).optional(),
  min_spice: spiceLevelSchema.optional(),
  max_spice: spiceLevelSchema.optional(),
  exclude_allergens: z.array(z.string().trim().min(1).max(50)).optional(),
  open_only: z.boolean().optional(),
  limit: z.number().int().min(1).max(30).default(10),
});
export type SearchRestaurantsInput = z.infer<typeof searchRestaurantsInputSchema>;

export const getMenuInputSchema = z.object({
  restaurant_id: z.string().trim().min(1).max(20),
  query: z.string().trim().max(120).optional(),
  safe_only: z.boolean().optional(),
  max_price: z.number().int().positive().max(100000).optional(),
  min_spice: spiceLevelSchema.optional(),
  max_spice: spiceLevelSchema.optional(),
});
export type GetMenuInput = z.infer<typeof getMenuInputSchema>;

export const addToCartInputSchema = z.object({
  dish_id: z.string().trim().min(1).max(20),
  quantity: z.number().int().min(1).max(50).default(1),
  replace_cart: z.boolean().optional(),
});
export type AddToCartInput = z.infer<typeof addToCartInputSchema>;

export const updateCartItemInputSchema = z.object({
  dish_id: z.string().trim().min(1).max(20),
  quantity: z.number().int().min(0).max(50),
});
export type UpdateCartItemInput = z.infer<typeof updateCartItemInputSchema>;

// Intentionally omits any `address` parameter so prompt injections cannot redirect delivery.
export const previewOrderInputSchema = z.object({
  note: z.string().trim().max(300).optional(),
});
export type PreviewOrderInput = z.infer<typeof previewOrderInputSchema>;

export const placeOrderInputSchema = z.object({
  confirmation_id: z.string().trim().min(1).max(120),
  high_value_confirmed: z.boolean().optional(),
});
export type PlaceOrderInput = z.infer<typeof placeOrderInputSchema>;

export const trackOrderInputSchema = z.object({
  order_id: z.string().trim().min(1).max(120),
});
export type TrackOrderInput = z.infer<typeof trackOrderInputSchema>;

export const cancelOrderInputSchema = z.object({
  order_id: z.string().trim().min(1).max(120),
  reason: z.string().trim().max(300).optional(),
});
export type CancelOrderInput = z.infer<typeof cancelOrderInputSchema>;

export const getPastOrdersInputSchema = z.object({
  limit: z.number().int().min(1).max(50).default(10),
});
export type GetPastOrdersInput = z.infer<typeof getPastOrdersInputSchema>;

export const dishSummarySchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: spiceLevelSchema,
  allergens: z.array(z.string()),
  price: z.number().int(),
  prep_minutes: z.number().int(),
  rating: z.number(),
  eta_minutes: z.number().int().optional(),
  eligible: z.boolean().optional(),
  ineligible_reasons: z.array(z.string()).optional(),
});
export type DishSummary = z.infer<typeof dishSummarySchema>;

export const cartTotalsSchema = z.object({
  subtotal: z.number().int().min(0),
  delivery_fee: z.number().int().min(0),
  gst: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type CartTotals = z.infer<typeof cartTotalsSchema>;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
}
