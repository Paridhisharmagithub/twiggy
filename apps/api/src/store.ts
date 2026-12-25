import fs from "node:fs";
import path from "node:path";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type Profile = { diet: Diet; allergens: string[]; city: string; budget?: number; address?: string };
export type Restaurant = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};
export type Dish = {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean; spice_level: number; allergens: string[]; price: number;
  prep_minutes: number; rating: number;
};

const datasetRoot = (() => {
  const candidates = [path.resolve(process.cwd(), "dataset/twiggy_genie_v1"), path.resolve(process.cwd(), "../../dataset/twiggy_genie_v1")];
  const root = candidates.find((candidate) => fs.existsSync(candidate));
  if (!root) throw new Error("Dataset not found. Expected dataset/twiggy_genie_v1 with restaurants.json and dishes.json.");
  return root;
})();

// The catalogue is read-only assignment seed data. User, cart, session, confirmation,
// conversation and order state is stored in PostgreSQL by neonRepository.ts.
export const restaurants: Restaurant[] = JSON.parse(fs.readFileSync(path.join(datasetRoot, "restaurants.json"), "utf8"));
export const dishes: Dish[] = JSON.parse(fs.readFileSync(path.join(datasetRoot, "dishes.json"), "utf8"));

const allergenAliases: Record<string, string> = {
  peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut", tree_nuts: "tree_nut", nuts: "tree_nut",
  milk: "dairy", milk_products: "dairy", soya: "soy", eggs: "egg", shellfishes: "shellfish"
};
function normalizeAllergen(value: string) {
  const normalized = value.toLowerCase().trim().replace(/[ -]+/g, "_");
  return allergenAliases[normalized] ?? normalized;
}

export function dishAllowed(dish: Dish, profile: Profile) {
  const allergens = new Set((profile.allergens ?? []).map(normalizeAllergen));
  if ((dish.allergens ?? []).some((allergen) => allergens.has(normalizeAllergen(allergen)))) return false;
  if (profile.diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly === true;
  if (profile.diet === "veg") return dish.veg_type === "veg";
  if (profile.diet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  return true;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latDelta = radians(b.lat - a.lat);
  const lngDelta = radians(b.lng - a.lng);
  const value = Math.sin(latDelta / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(lngDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function travelMinutes(distanceKm: number) {
  // Configurable approximation for food-delivery travel. This is not a live routing ETA.
  const speedKmh = Number(process.env.DELIVERY_SPEED_KMH || 30);
  return Math.max(5, Math.ceil(distanceKm / (Number.isFinite(speedKmh) && speedKmh > 0 ? speedKmh : 30) * 60));
}
