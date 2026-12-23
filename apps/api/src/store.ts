import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";

export type Diet = "veg"|"jain"|"eggetarian"|"nonveg";
export type Profile = { diet: Diet; allergens: string[]; city: string; budget?: number; address?: string };
export type Restaurant = { id:string; name:string; city:string; cuisine:string; description:string; lat:number; lng:number; rating:number; open_hours:string; is_open:boolean; price_band:number };
export type Dish = { id:string; restaurant_id:string; name:string; veg_type:"veg"|"egg"|"nonveg"; jain_friendly:boolean; spice_level:number; allergens:string[]; price:number; prep_minutes:number; rating:number };
export type CartItem = { dishId:string; quantity:number };

const datasetRoot = (() => {
  const candidates = [path.resolve(process.cwd(), "dataset/twiggy_genie_v1"), path.resolve(process.cwd(), "../../dataset/twiggy_genie_v1")];
  return candidates.find((p) => fs.existsSync(p))!;
})();

export const restaurants: Restaurant[] = JSON.parse(fs.readFileSync(path.join(datasetRoot, "restaurants.json"), "utf8"));
export const dishes: Dish[] = JSON.parse(fs.readFileSync(path.join(datasetRoot, "dishes.json"), "utf8"));

export type User = { id:string; name:string; email:string; passwordHash:string; profile:Profile; token:string };
export type Cart = { userId:string; items:CartItem[] };
export type Confirmation = { id:string; userId:string; cartHash:string; expiresAt:number };
export type Order = { id:string; userId:string; items:CartItem[]; total:number; status:"PLACED"|"ACCEPTED"|"PREPARING"|"OUT_FOR_DELIVERY"|"DELIVERED"; restaurantId:string; createdAt:string };

export const users = new Map<string, User>();
export const carts = new Map<string, Cart>();
export const confirmations = new Map<string, Confirmation>();
export const orders = new Map<string, Order>();

export function createUser(profile:Profile, name="Eval User", email=`eval-${randomUUID()}@twiggy.local`, password="eval"): User {
  const user: User = { id: randomUUID(), name, email, passwordHash:bcrypt.hashSync(password,12), profile, token: `tw_${randomUUID().replace(/-/g,"")}` };
  users.set(user.id, user);
  carts.set(user.id, { userId:user.id, items:[] });
  return user;
}

export function verifyPassword(user:User,password:string) {
  return bcrypt.compareSync(password,user.passwordHash);
}

export function findUserByToken(token:string) {
  return [...users.values()].find((u) => u.token === token);
}

export function getCart(userId:string) {
  return carts.get(userId) ?? { userId, items:[] };
}

export function dishAllowed(dish:Dish, profile:Profile) {
  const allergens = profile.allergens.map((x) => x.toLowerCase());
  if (dish.allergens.some((a) => allergens.includes(a.toLowerCase()))) return false;
  if (profile.diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly;
  if (profile.diet === "veg") return dish.veg_type === "veg";
  if (profile.diet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  return true;
}

export function cartTotal(cart:Cart) {
  return cart.items.reduce((sum, item) => sum + (dishes.find((d) => d.id === item.dishId)?.price ?? 0) * item.quantity, 0);
}

export function cartHash(cart:Cart) {
  return JSON.stringify(cart.items.map((i) => [i.dishId,i.quantity]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
}

export function haversineKm(a:{lat:number;lng:number}, b:{lat:number;lng:number}) {
  const rad = (x:number) => x * Math.PI / 180;
  const dLat=rad(b.lat-a.lat), dLng=rad(b.lng-a.lng);
  const x=Math.sin(dLat/2)**2 + Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLng/2)**2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
}

export function travelMinutes(distanceKm:number) {
  return Math.max(5, Math.ceil(distanceKm / 30 * 60));
}

export function createConfirmation(userId:string) {
  const cart=getCart(userId);
  const confirmation:Confirmation={id:`CONF-${randomUUID().slice(0,8).toUpperCase()}`,userId,cartHash:cartHash(cart),expiresAt:Date.now()+10*60_000};
  confirmations.set(confirmation.id, confirmation);
  return confirmation;
}
