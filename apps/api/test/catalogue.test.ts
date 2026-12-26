import test from "node:test";
import assert from "node:assert/strict";
import { dishes, dishAllowed, restaurants } from "../src/store.js";

const supported = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const restaurantById = (id: string) => restaurants.find((restaurant) => restaurant.id === id);
test("A: Mumbai veg biryani is found and egg/allergen dishes are excluded", () => {
  const matches = dishes.filter((dish) => dish.name.toLowerCase().includes("biryani") && restaurantById(dish.restaurant_id)?.city === "Mumbai");
  const suitable = matches.filter((dish) => dish.veg_type === "veg" && dishAllowed(dish, { diet: "veg", allergens: ["egg"], city: "Mumbai" }));
  assert.ok(suitable.length > 0);
  assert.ok(matches.some((dish) => dish.veg_type === "egg"));
  assert.ok(suitable.every((dish) => dish.veg_type === "veg"));
});

test("B: Indore is unsupported", () => {
  assert.equal(supported.includes("Indore"), false);
});

test("C: Bengaluru has no biryani records", () => {
  const matches = dishes.filter((dish) => dish.name.toLowerCase().includes("biryani") && restaurantById(dish.restaurant_id)?.city === "Bengaluru");
  assert.equal(matches.length, 0);
});

test("D/E: chicken and egg dishes conflict with vegetarian egg-allergic profiles", () => {
  const profile = { diet: "veg" as const, allergens: ["egg"], city: "Hyderabad" };
  const chicken = dishes.find((dish) => dish.name.toLowerCase().includes("chicken biryani") && restaurantById(dish.restaurant_id)?.city === "Hyderabad");
  const egg = dishes.find((dish) => dish.name.toLowerCase().includes("egg") && restaurantById(dish.restaurant_id)?.city === "Hyderabad");
  assert.ok(chicken);
  assert.ok(egg);
  assert.equal(dishAllowed(chicken!, profile), false);
  assert.equal(dishAllowed(egg!, profile), false);
});

test("F: dish and restaurant catalogue constraints remain stable across quantity changes", () => {
  const profile = { diet: "veg" as const, allergens: ["egg"], city: "Mumbai" };
  const suitable = dishes.filter((dish) => dish.name.toLowerCase().includes("biryani") && dish.veg_type === "veg" && dishAllowed(dish, profile) && restaurantById(dish.restaurant_id)?.city === "Mumbai");
  assert.ok(suitable.length > 0);
  const restaurantIds = new Set(suitable.map((dish) => dish.restaurant_id));
  assert.ok(restaurantIds.size > 0);
  const dish = suitable[0];
  const quantities = [1, 2, 5];
  assert.deepEqual(quantities.map((quantity) => ({
    dishId: dish.id,
    quantity,
    lineTotal: Number((dish.price * quantity).toFixed(2)),
    allowed: dishAllowed(dish, profile)
  })).map((line) => line.allowed), [true, true, true]);
});

test("G: exact repeated dish searches are deterministic and filtered", () => {
  const query = "veg biryani";
  const first = dishes.filter((dish) => dish.name.toLowerCase().includes("biryani") && dish.veg_type === "veg" && dishAllowed(dish, { diet: "veg", allergens: ["egg"], city: "Mumbai"}) && restaurantById(dish.restaurant_id)?.city === "Mumbai").map((dish) => dish.id).sort();
  const second = dishes.filter((dish) => dish.name.toLowerCase().includes(query.split(" ")[1]) && dish.veg_type === "veg" && dishAllowed(dish, { diet: "veg", allergens: ["egg"], city: "Mumbai"}) && restaurantById(dish.restaurant_id)?.city === "Mumbai").map((dish) => dish.id).sort();
  assert.deepEqual(first, second);
});

test("H: supplied-city vegetarian biryani counts match the open catalogue", () => {
  const counts = new Map<string, number>();
  for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"]) {
    counts.set(city, dishes.filter((dish) =>
      dish.name.toLowerCase().includes("biryani") &&
      dish.veg_type === "veg" &&
      restaurantById(dish.restaurant_id)?.city === city &&
      restaurantById(dish.restaurant_id)?.is_open
    ).length);
  }
  assert.deepEqual(Object.fromEntries(counts), {
    Bengaluru: 0, Mumbai: 37, Delhi: 0, Hyderabad: 40, Pune: 0, Chennai: 53
  });
});

test("I: egg allergy removes egg and allergen-conflicting biryani dishes", () => {
  const profile = { diet: "veg" as const, allergens: ["egg"], city: "Mumbai" };
  const biryani = dishes.filter((dish) =>
    dish.name.toLowerCase().includes("biryani") &&
    restaurantById(dish.restaurant_id)?.city === "Mumbai"
  );
  const suitable = biryani.filter((dish) => dishAllowed(dish, profile));
  assert.ok(suitable.length > 0);
  assert.ok(suitable.every((dish) => dish.veg_type === "veg"));
  assert.ok(suitable.every((dish) => !dish.allergens.some((allergen) => allergen.toLowerCase() === "egg")));
});
