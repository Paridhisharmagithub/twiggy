import test from "node:test";
import assert from "node:assert/strict";
import { parseCartQuantityChange, resolveCandidateSelection } from "../src/selection.js";

const candidates = [
  { restaurantId: "R085", restaurantName: "Sweet Corner 85", dishId: "D001", dishName: "Regular Masala Dosa", price: 180 },
  { restaurantId: "R085", restaurantName: "Sweet Corner 85", dishId: "D002", dishName: "Masala Dosa (Large)", price: 240 }
];

test("resolves restaurant and regular dish with quantity", () => {
  const result = resolveCandidateSelection("Sweet Corner 85 regular 2", candidates);
  assert.equal(result.candidate?.dishId, "D001");
  assert.equal(result.quantity, 2);
});

test("make it quantity command parses deterministically", () => {
  assert.equal(parseCartQuantityChange("Make it one"), 1);
  assert.equal(parseCartQuantityChange("Change it to 3"), 3);
});

test("ambiguous candidates are not randomly selected", () => {
  const duplicate = [
    { ...candidates[0], dishId: "D003", dishName: "Regular Masala Dosa" },
    candidates[0]
  ];
  const result = resolveCandidateSelection("Sweet Corner 85 Regular Masala Dosa 2", duplicate);
  assert.equal(result.candidate, undefined);
  assert.equal(result.ambiguous, true);
});
