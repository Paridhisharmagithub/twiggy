import { dishAllowed, haversineKm, travelMinutes, type Dish, type Profile, type Restaurant } from "./store.js";

export type DishSearchArgs = {
  dishQuery?: string;
  city?: string;
  veg?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  minSpice?: number;
  excludeAllergens?: string[];
  limit?: number;
};

export type DishSearchMatch = {
  dish: Dish;
  restaurant: Restaurant;
  etaMinutes: number;
  distanceKm: number;
  excludeAllergens: string[];
};

const allergenAliases: Record<string, string> = {
  peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut", tree_nuts: "tree_nut", nuts: "tree_nut",
  milk: "dairy", milk_products: "dairy", soya: "soy", eggs: "egg", shellfishes: "shellfish"
};

export function normalizeExcludedAllergens(values: string[] = []) {
  return [...new Set(values.map((value) => value.toLowerCase().trim().replace(/[ -]+/g, "_")).filter(Boolean).map((value) => allergenAliases[value] ?? value))].sort();
}

export function dishAllowedWithExclusions(dish: Dish, profile: Profile, excludeAllergens: string[] = []) {
  return dishAllowed(dish, { ...profile, allergens: normalizeExcludedAllergens([...(profile.allergens ?? []), ...excludeAllergens]) });
}

export function dishNameMatches(dish: Dish, query: string) {
  const normalizedQuery = query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const normalizedName = dish.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!normalizedQuery) return false;
  if (normalizedName.includes(normalizedQuery)) return true;
  const terms = normalizedQuery.split(/\s+/).filter((term) => term && !["dish", "item"].includes(term));
  const vegTerms = terms.filter((term) => ["veg", "vegetarian"].includes(term));
  const remainingTerms = terms.filter((term) => !["veg", "vegetarian"].includes(term));
  if (vegTerms.length && dish.veg_type !== "veg") return false;
  return remainingTerms.every((term) => normalizedName.includes(term)) || terms.every((term) => normalizedName.includes(term));
}

export function searchCatalogueDishes(
  profile: Profile,
  args: DishSearchArgs,
  restaurants: Restaurant[],
  dishes: Dish[],
  cityPoints: Record<string, { lat: number; lng: number }>
): DishSearchMatch[] {
  const city = args.city ?? profile.city;
  const excluded = normalizeExcludedAllergens(args.excludeAllergens ?? []);
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
  return dishes.flatMap((dish) => {
    const restaurant = restaurantById.get(dish.restaurant_id);
    if (!restaurant || restaurant.city.toLowerCase() !== city.toLowerCase() || !restaurant.is_open) return [];
    if (args.dishQuery?.trim() && !dishNameMatches(dish, args.dishQuery)) return [];
    if (args.veg && dish.veg_type !== "veg") return [];
    if (args.minSpice != null && dish.spice_level < args.minSpice) return [];
    const maxPrice = args.maxPrice ?? profile.budget;
    if (maxPrice != null && dish.price > maxPrice) return [];
    if (args.minRating != null && dish.rating < args.minRating) return [];
    if (!dishAllowedWithExclusions(dish, profile, excluded)) return [];
    const origin = cityPoints[profile.city] ?? cityPoints[restaurant.city] ?? cityPoints.Bengaluru;
    const distanceKm = haversineKm({ lat: restaurant.lat, lng: restaurant.lng }, origin);
    const etaMinutes = dish.prep_minutes + travelMinutes(distanceKm);
    if (args.maxEta != null && etaMinutes > args.maxEta) return [];
    return [{ dish, restaurant, etaMinutes, distanceKm: Number(distanceKm.toFixed(1)), excludeAllergens: excluded }];
  }).sort((a, b) => b.dish.rating - a.dish.rating).slice(0, Math.min(Math.max(args.limit ?? 8, 1), 10));
}

export type StructuredFoodSearch = DishSearchArgs & { city: string; limit: 10 };

export function parseStructuredFoodSearch(message: string, city: string, currentExclusions: string[] = []): StructuredFoodSearch | undefined {
  const text = message.trim();
  const isSearchRequest = /\b(?:find|search|show|order|get|recommend|looking\s+for|want)\b/i.test(text);
  const spiceWords = /\b(?:spicy|hot)\b/i.test(text);
  const veg = /\b(?:vegetarian|veg)\b/i.test(text);
  const hasAllergenConstraint = /\b(?:no|without|avoid|free\s+of)\s+(?:the\s+)?(?:peanuts?|groundnuts?)\b/i.test(text);
  const priceMatch = text.match(/\b(?:under|below|less\s+than|at\s+most)\s*(?:₹|rs\.?\s*)?([\d,]+)/i);
  const etaMatch = text.match(/\b(?:within|arrive\s+in|arrives\s+in|arrive\s+within|arrives\s+within|under)\s*(\d+)\s*(?:minutes?|mins?)\b/i);
  if (!isSearchRequest || (!spiceWords && !veg && !hasAllergenConstraint && !priceMatch && !etaMatch)) return undefined;

  let minSpice: number | undefined;
  if (/\b(?:very\s+spicy|extra\s+hot)\b/i.test(text)) minSpice = 5;
  else if (/\bmoderately\s+spicy\b/i.test(text)) minSpice = 3;
  else if (spiceWords) minSpice = 4;

  const requestExclusions = hasAllergenConstraint ? ["peanut"] : [];
  const excludeAllergens = normalizeExcludedAllergens([...currentExclusions, ...requestExclusions]);
  let query = text
    .replace(/^\s*(?:(?:i(?:'m)?\s+)?(?:looking\s+for|want|need)|find|search(?:\s+for)?|show(?:\s+me)?|order|get|recommend(?:\s+me)?)\s+/i, "")
    .replace(/\bi['’]m\b/gi, " ")
    .replace(/\b(?:very|extra|moderately)?\s*(?:spicy|hot)\b/gi, " ")
    .replace(/\b(?:vegetarian|veg)\b/gi, " ")
    .replace(/\b(?:no|without|avoid|free\s+of)\s+(?:the\s+)?(?:peanuts?|groundnuts?)\b/gi, " ")
    .replace(/\b(?:under|below|less\s+than|at\s+most)\s*(?:₹|rs\.?\s*)?[\d,]+/gi, " ")
    .replace(/\b(?:within|arrive\s+in|arrives\s+in|arrive\s+within|arrives\s+within|under)\s*\d+\s*(?:minutes?|mins?)\b/gi, " ")
    .replace(/\b(?:something|anything|food|foods|meal|dish|options?)\b/gi, " ")
    .replace(/\b(?:that|which|please|me|some|a|an|the|i|am|i'm|and|it|is|to|for|order)\b/gi, " ")
    .replace(/[^a-zA-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

  return {
    city,
    ...(query ? { dishQuery: query } : {}),
    ...(veg ? { veg: true } : {}),
    ...(minSpice != null ? { minSpice } : {}),
    ...(priceMatch ? { maxPrice: Number(priceMatch[1].replace(/,/g, "")) } : {}),
    ...(etaMatch ? { maxEta: Number(etaMatch[1]) } : {}),
    ...(excludeAllergens.length ? { excludeAllergens } : {}),
    limit: 10
  };
}
