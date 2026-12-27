export type Candidate = {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  price: number;
  excludeAllergens?: string[];
};

const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const ordinalWords: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };

function normalized(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function ordinalSelection(message: string) {
  const match = message.toLowerCase().match(/\b(first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))\s*(?:one|option|item)?\b|\b(first|second|third|fourth|fifth)\s+one\b/);
  if (!match) return undefined;
  const token = match[1] ?? match[2];
  return ordinalWords[token] ?? Number(token.replace(/(?:st|nd|rd|th)$/i, ""));
}

function requestedQuantity(message: string) {
  const match = message.match(/\b(?:add|make|want|order|take|give\s+me)\s+(one|two|three|four|five|\d+)\b/i)
    ?? message.match(/\b(one|two|three|four|five|\d+)\s+[a-z][a-z -]*s\b/i)
    ?? message.match(/\s(\d+)\s*$/);
  if (!match) return 1;
  return numberWords[match[1].toLowerCase()] ?? Number(match[1]);
}

export function resolveCandidateSelection(message: string, candidates: Candidate[]) {
  const lower = normalized(message);
  const ordinal = ordinalSelection(message);
  if (ordinal !== undefined) {
    const candidate = candidates[ordinal - 1];
    return candidate ? { candidate, quantity: requestedQuantity(message), matchedBy: "ordinal" as const }
      : { candidate: undefined, quantity: 1, ambiguous: false, matchedBy: "none" as const };
  }

  const id = message.match(/\bD\d{3,}\b/i)?.[0].toUpperCase();
  if (id) {
    const matches = candidates.filter((candidate) => candidate.dishId.toUpperCase() === id);
    return matches.length === 1 ? { candidate: matches[0], quantity: requestedQuantity(message), matchedBy: "id" as const }
      : { candidate: undefined, quantity: 1, ambiguous: matches.length > 1, matchedBy: "none" as const };
  }

  const priceMatch = /₹|\brs\.?\b|\binr\b|\bprice\b|\bat\s+\d/i.test(message)
    ? message.match(/(?:₹|rs\.?|inr)?\s*([\d,]{2,})/i)
    : message.match(/\b(\d{3,})\b/);
  const price = priceMatch ? Number((priceMatch[1] ?? priceMatch[2]).replace(/,/g, "")) : undefined;
  let matches = candidates;
  if (price !== undefined) matches = matches.filter((candidate) => candidate.price === price);
  if (/\bregular\b/i.test(message)) matches = matches.filter((candidate) => /\bregular\b/i.test(candidate.dishName));
  if (/\blarge\b/i.test(message)) matches = matches.filter((candidate) => /\blarge\b/i.test(candidate.dishName));
  const restaurantTerms = [...new Set(candidates.map((candidate) => normalized(candidate.restaurantName)))];
  const namedRestaurants = restaurantTerms.filter((name) => lower.includes(name));
  if (namedRestaurants.length) matches = matches.filter((candidate) => namedRestaurants.includes(normalized(candidate.restaurantName)));

  const usefulWords = lower.split(" ").filter((word) => !["add", "to", "cart", "the", "a", "an", "i", "want", "get", "please", "yes", "it", "this", "one", "from", "at", "for", "rs", "inr", "d", "regular", "large", "small", "quantity", "qty", "make", "two", "three", "four", "five", "one"].includes(word) && !/^\d+$/.test(word) && !/\d/.test(word));
  const dishMatches = matches.filter((candidate) => {
    const dish = normalized(candidate.dishName);
    const words = usefulWords.filter((word) => !normalized(candidate.restaurantName).includes(word)).map((word) => word.endsWith("s") ? word.slice(0, -1) : word);
    return words.length > 0 && words.every((word) => dish.includes(word));
  });
  if (dishMatches.length) matches = dishMatches;
  else if (!namedRestaurants.length && price === undefined) matches = [];

  return matches.length === 1
    ? { candidate: matches[0], quantity: requestedQuantity(message), matchedBy: price !== undefined ? "price" as const : "name" as const }
    : { candidate: undefined, quantity: requestedQuantity(message), ambiguous: matches.length > 1, matchedBy: "none" as const };
}

export function parseCartQuantityChange(message: string) {
  const match = message.match(/\b(?:make|change|set)\s+(?:it|this|the\s+\w+|them|quantity)\s+(?:to\s+)?(\d+|one|two|three|four|five)\b/i)
    ?? message.match(/^\s*(?:make\s+it\s+)?(one|two|three|four|five)\s*\.?\s*$/i);
  if (!match) return undefined;
  return /^\d+$/.test(match[1]) ? Number(match[1]) : numberWords[match[1].toLowerCase()];
}
