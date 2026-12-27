import test from "node:test";
import assert from "node:assert/strict";
import { dishes, restaurants } from "../src/store.js";
import { dishAllowedWithExclusions, parseStructuredFoodSearch, searchCatalogueDishes } from "../src/searchIntent.js";

const cityPoints = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 }, Mumbai: { lat: 19.076, lng: 72.8777 }, Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 }, Chennai: { lat: 13.0827, lng: 80.2707 }, Pune: { lat: 18.5204, lng: 73.8567 }
};
const profile = { diet: "veg" as const, allergens: ["egg"], city: "Bengaluru", budget: 1000 };

test("spicy vegetarian request maps to metadata and does not become a dish-name search", () => {
  const parsed = parseStructuredFoodSearch("Find spicy vegetarian food under ₹300.", profile.city);
  assert.deepEqual(parsed, { city: "Bengaluru", veg: true, minSpice: 4, maxPrice: 300, limit: 10 });
  assert.equal(parsed?.dishQuery, undefined);
});

test("very spicy vegetarian request uses spice level five", () => {
  assert.deepEqual(parseStructuredFoodSearch("Find very spicy vegetarian food.", profile.city), {
    city: "Bengaluru", veg: true, minSpice: 5, limit: 10
  });
});

test("moderately spicy request uses spice level three", () => {
  assert.equal(parseStructuredFoodSearch("Find moderately spicy vegetarian food.", profile.city)?.minSpice, 3);
});

test("spicy request with a delivery limit maps to an ETA filter", () => {
  assert.deepEqual(parseStructuredFoodSearch("Find something spicy within 30 minutes.", profile.city), {
    city: "Bengaluru", minSpice: 4, maxEta: 30, limit: 10
  });
});

test("peanut and groundnut wording maps to the canonical peanut exclusion", () => {
  assert.deepEqual(parseStructuredFoodSearch("Find spicy food without peanuts.", profile.city), {
    city: "Bengaluru", minSpice: 4, excludeAllergens: ["peanut"], limit: 10
  });
  assert.equal(parseStructuredFoodSearch("Find spicy food without groundnuts.", profile.city)?.excludeAllergens?.[0], "peanut");
});

test("combined descriptive request produces the required structured filters", () => {
  const parsed = parseStructuredFoodSearch("Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.", profile.city);
  assert.deepEqual(parsed, {
    city: "Bengaluru", veg: true, minSpice: 4, maxPrice: 300, maxEta: 30, excludeAllergens: ["peanut"], limit: 10
  });
  assert.equal(parsed?.dishQuery, undefined);
});

test("named dish words remain a dishQuery while spicy remains a metadata filter", () => {
  const parsed = parseStructuredFoodSearch("Find spicy paneer under ₹300.", profile.city);
  assert.equal(parsed?.dishQuery, "paneer");
  assert.equal(parsed?.minSpice, 4);
  assert.notEqual(parsed?.dishQuery, "spicy");
});

test("combined search returns only actual eligible catalogue records", () => {
  const filters = parseStructuredFoodSearch("Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.", profile.city)!;
  const matches = searchCatalogueDishes(profile, filters, restaurants, dishes, cityPoints);
  assert.ok(matches.length > 0);
  for (const match of matches) {
    assert.equal(match.dish.veg_type, "veg");
    assert.ok(match.dish.spice_level >= 4);
    assert.ok(match.dish.price <= 300);
    assert.ok(match.etaMinutes <= 30);
    assert.equal(match.restaurant.is_open, true);
    assert.ok(!match.dish.allergens.some((value) => ["peanut", "peanuts", "groundnut", "groundnuts"].includes(value.toLowerCase())));
  }
});

test("request exclusions prevent a groundnut dish from passing mutation and order guard logic", () => {
  const groundnutDish = dishes.find((dish) => dish.allergens.some((allergen) => /^(peanut|peanuts|groundnut|groundnuts)$/i.test(allergen)));
  assert.ok(groundnutDish);
  assert.equal(dishAllowedWithExclusions(groundnutDish!, { diet: "veg", allergens: [], city: "Bengaluru" }, ["peanuts"]), false);
  const restaurant = restaurants.find((item) => item.id === groundnutDish!.restaurant_id);
  assert.ok(restaurant);
  const matches = searchCatalogueDishes({ diet: "veg", allergens: [], city: restaurant!.city }, {
    dishQuery: groundnutDish!.name, excludeAllergens: ["groundnut"]
  }, restaurants, dishes, cityPoints);
  assert.ok(matches.every((match) => match.dish.id !== groundnutDish!.id));
});
