export type Candidate = {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  price: number;
};

export function resolveCandidateSelection(message: string, candidates: Candidate[]) {
  const lower = message.toLowerCase();
  const trailingQuantity = message.match(/\b(\d+)\s*$/);
  const quantity = trailingQuantity ? Number(trailingQuantity[1]) : 1;
  const matches = candidates.filter((candidate) => {
    const restaurant = candidate.restaurantName.toLowerCase();
    const dish = candidate.dishName.toLowerCase();
    if (!lower.includes(restaurant)) return false;
    if (/\bregular\b/.test(lower) && !dish.includes("regular")) return false;
    if (/\blarge\b/.test(lower) && !dish.includes("large")) return false;
    if (/\bregular\b/.test(lower) && dish.includes("regular")) return true;
    if (/\blarge\b/.test(lower) && dish.includes("large")) return true;
    if (!lower.includes("dosa") && !lower.includes(dish)) return false;
    if (lower.includes("dosa") && !dish.includes("dosa")) return false;
    return lower.includes(dish) || lower.includes("dosa");
  });
  return matches.length === 1 ? { candidate: matches[0], quantity } : { candidate: undefined, quantity, ambiguous: matches.length > 1 };
}

export function parseCartQuantityChange(message: string) {
  const match = message.match(/\b(?:make|change)\s+(?:it|this|the\s+dosa|them)\s+(?:to\s+)?(\d+|one|two|three|four|five)\b/i);
  if (!match) return undefined;
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  return /^\d+$/.test(match[1]) ? Number(match[1]) : words[match[1].toLowerCase()];
}
