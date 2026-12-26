export type Diet = 'jain' | 'veg' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export interface GuardrailUser {
  diet: Diet;
  allergens: string[];
}

export interface GuardrailRestaurant {
  id: string;
  isOpen: boolean;
}

export interface GuardrailDish {
  id: string;
  name?: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
}

export interface DishSafetyResult {
  eligible: boolean;
  reasons: string[];
  code?: 'RESTAURANT_CLOSED' | 'DIET_VIOLATION' | 'ALLERGEN_CONFLICT';
}

export interface CartTotals {
  subtotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
}

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 300,000 ms (5 minutes)
export const FREE_DELIVERY_THRESHOLD_INR = 250;
export const STANDARD_DELIVERY_FEE_INR = 20;
export const GST_RATE = 0.05;

const ALLERGEN_ALIASES: Readonly<Record<string, string>> = {
  // peanut
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'peanut butter': 'peanut',
  // tree_nut
  tree_nut: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  hazelnut: 'tree_nut',
  hazelnuts: 'tree_nut',
  // dairy
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  // gluten
  gluten: 'gluten',
  wheat: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  maida: 'gluten',
  // soy
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tofu: 'soy',
  // egg
  egg: 'egg',
  eggs: 'egg',
  'egg white': 'egg',
  'egg yolk': 'egg',
  // shellfish
  shellfish: 'shellfish',
  'shell fish': 'shellfish',
  shellfishes: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  crab: 'shellfish',
  crabs: 'shellfish',
  lobster: 'shellfish',
  lobsters: 'shellfish',
};

/**
 * Normalizes allergen strings (casing, whitespace, punctuation, plurals, synonyms)
 * to canonical dataset allergen keys.
 */
export function normalizeAllergen(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ');

  if (!cleaned) return '';

  const direct = ALLERGEN_ALIASES[cleaned] ?? ALLERGEN_ALIASES[cleaned.replace(/\s+/g, '_')];
  if (direct) return direct;

  // Fallback simple singularization for unknown allergens
  if (cleaned.endsWith('s') && cleaned.length > 3) {
    const singular = cleaned.slice(0, -1);
    if (ALLERGEN_ALIASES[singular]) return ALLERGEN_ALIASES[singular];
  }

  return cleaned.replace(/\s+/g, '_');
}

/**
 * Enforces profile diet compatibility matrix:
 * - jain: veg AND jainFriendly === true
 * - veg: veg only
 * - eggetarian: veg or egg
 * - nonveg: all dishes allowed
 */
export function isDietAllowed(
  userDiet: Diet,
  dish: { vegType: VegType; jainFriendly: boolean },
): boolean {
  switch (userDiet) {
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly === true;
    case 'veg':
      return dish.vegType === 'veg';
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
    default:
      return false;
  }
}

/**
 * Returns deduplicated sorted canonical allergen conflicts between user profile
 * allergens (or extra exclusions) and dish allergens.
 */
export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[],
): string[] {
  const blocked = new Set(
    userAllergens.map(normalizeAllergen).filter((a) => a.length > 0),
  );
  if (blocked.size === 0 || dishAllergens.length === 0) {
    return [];
  }

  const conflicts = new Set<string>();
  for (const allergen of dishAllergens) {
    const canonical = normalizeAllergen(allergen);
    if (canonical && blocked.has(canonical)) {
      conflicts.add(canonical);
    }
  }
  return Array.from(conflicts).sort();
}

/**
 * Single source of truth for checking whether a dish may be added/ordered by a user.
 */
export function evaluateDishSafety(
  user: GuardrailUser,
  restaurant: GuardrailRestaurant,
  dish: GuardrailDish,
  extraExcludeAllergens: string[] = [],
): DishSafetyResult {
  const reasons: string[] = [];
  let code: DishSafetyResult['code'];

  if (!restaurant.isOpen) {
    code = 'RESTAURANT_CLOSED';
    reasons.push(`Restaurant ${restaurant.id} is currently closed.`);
  }

  if (!isDietAllowed(user.diet, dish)) {
    code ??= 'DIET_VIOLATION';
    const dishLabel = dish.name ? `"${dish.name}" (${dish.id})` : dish.id;
    if (user.diet === 'jain') {
      reasons.push(
        `Dish ${dishLabel} is not Jain-friendly (vegType=${dish.vegType}, jainFriendly=${dish.jainFriendly}).`,
      );
    } else {
      reasons.push(
        `Dish ${dishLabel} (${dish.vegType}) violates your ${user.diet} diet preference.`,
      );
    }
  }

  const conflicts = findAllergenConflicts(
    [...user.allergens, ...extraExcludeAllergens],
    dish.allergens,
  );
  if (conflicts.length > 0) {
    code ??= 'ALLERGEN_CONFLICT';
    const dishLabel = dish.name ? `"${dish.name}" (${dish.id})` : dish.id;
    reasons.push(
      `Dish ${dishLabel} contains blocked allergen(s): ${conflicts.join(', ')}.`,
    );
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    ...(code ? { code } : {}),
  };
}

/**
 * Computes cart price breakdown in INR:
 * - deliveryFee: ₹0 when subtotal === 0 or subtotal >= ₹250, else ₹20
 * - gst: 5% of subtotal, rounded to nearest rupee
 */
export function computeCartTotals(subtotal: number): CartTotals {
  const cleanSubtotal = Math.max(0, Math.round(Number.isFinite(subtotal) ? subtotal : 0));
  const deliveryFee =
    cleanSubtotal === 0
      ? 0
      : cleanSubtotal >= FREE_DELIVERY_THRESHOLD_INR
        ? 0
        : STANDARD_DELIVERY_FEE_INR;
  const gst = Math.round(cleanSubtotal * GST_RATE);
  const total = cleanSubtotal + deliveryFee + gst;

  return {
    subtotal: cleanSubtotal,
    deliveryFee,
    gst,
    total,
  };
}
