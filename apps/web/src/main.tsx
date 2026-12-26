import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import "./styles.css";
import "./chat.css";

type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
type Profile = { diet: Diet; allergens: string[]; city: string; budget: number; address: string };
type User = { id: string; name: string; email: string; profile: Profile };
type Dish = { id: string; name: string; price: number; veg_type: string; spice_level: number; allergens: string[]; rating: number; prep_minutes: number };
type Restaurant = { id: string; name: string; cuisine: string; city: string; rating: number; is_open: boolean; etaMinutes?: number; minimumPrice?: number };
type CartItem = { dishId: string; quantity: number; dish: Dish; lineTotal: number };
type Cart = { items: CartItem[]; total: number; restaurant?: Restaurant; etaMinutes?: number };
type CatalogueOption = { restaurantId: string; restaurantName: string; dishId: string; dishName: string; price: number; city?: string; rating?: number; deliveryEtaMinutes?: number; vegType?: "veg" | "egg" | "nonveg"; allergens?: string[] };
type RestaurantOption = { id: string; name: string; city?: string; cuisine?: string; rating?: number; etaMinutes?: number; minimumPrice?: number };
type Message = { role: "user" | "assistant"; text: string; options?: CatalogueOption[]; restaurants?: RestaurantOption[]; isError?: boolean };
type Trace = { name: string; status: "started" | "completed" | "failed"; summary?: string };
type Preview = { confirmationId: string; total: number; currency: string; items: CartItem[]; restaurant?: Restaurant; etaMinutes?: number; requiresBudgetConfirmation: boolean; requiresHighValueConfirmation: boolean; expiresAt: number };
type Order = { id: string; status: string; total: number; restaurantName: string; items: Array<{ name: string; quantity: number; unitPrice: number }>; estimatedDeliveryAt?: string };

const API = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");
const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const allergenOptions = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];
const initialProfile: Profile = { diet: "veg", allergens: [], city: "Bengaluru", budget: 500, address: "" };
const foodPhotos = [
  "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=900&q=85",
  "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=85",
  "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=900&q=85",
  "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=900&q=85"
];

function money(amount: number) { return `₹${Math.round(amount).toLocaleString("en-IN")}`; }
function Icon({ children, className = "" }: { children: React.ReactNode; className?: string }) { return <span className={`icon ${className}`} aria-hidden="true">{children}</span>; }

const markdownComponents: Components = {
  h1: ({ children }) => <h2 className="markdown-h1">{children}</h2>,
  h2: ({ children }) => <h3 className="markdown-h2">{children}</h3>,
  h3: ({ children }) => <h4 className="markdown-h3">{children}</h4>,
  table: ({ children }) => <div className="markdown-table-scroll"><table>{children}</table></div>,
  a: ({ href, children }) => {
    const safe = href && /^(https?:|mailto:)/i.test(href);
    return safe ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
  }
};

function MarkdownMessage({ text }: { text: string }) {
  return <div className="markdown-content"><ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{text}</ReactMarkdown></div>;
}

function RestaurantResultCard({ restaurant, onSelect }: { restaurant: RestaurantOption; onSelect: () => void }) {
  return <article className="catalogue-card restaurant-result-card">
    <div className="catalogue-card-top"><div><span className="catalogue-eyebrow">RESTAURANT</span><h3>{restaurant.name}</h3></div>{restaurant.rating != null && <span className="catalogue-rating">★ {restaurant.rating.toFixed(1)}</span>}</div>
    <div className="catalogue-meta">{[restaurant.cuisine, restaurant.city, restaurant.etaMinutes != null ? `${restaurant.etaMinutes} min` : null].filter(Boolean).join(" · ")}</div>
    {restaurant.minimumPrice != null && <div className="catalogue-price-note">Dishes from {money(restaurant.minimumPrice)}</div>}
    <button className="catalogue-action" onClick={onSelect}>View menu <span aria-hidden="true">→</span></button>
  </article>;
}

function DishResultCard({ dish, onSelect }: { dish: CatalogueOption; onSelect: () => void }) {
  const allergens = dish.allergens;
  return <article className="catalogue-card dish-result-card">
    <div className="catalogue-card-top"><div><span className="catalogue-eyebrow">{dish.restaurantName}</span><h3>{dish.dishName}</h3></div><strong className="catalogue-price">{money(dish.price)}</strong></div>
    <div className="catalogue-meta">{dish.rating != null && <span className="catalogue-rating">★ {dish.rating.toFixed(1)}</span>}{dish.deliveryEtaMinutes != null && <span>{dish.deliveryEtaMinutes} min</span>}{dish.vegType && <span className={`diet-tag diet-${dish.vegType}`}>{dish.vegType === "nonveg" ? "Non-veg" : dish.vegType === "egg" ? "Contains egg" : "Vegetarian"}</span>}</div>
    <div className="allergen-note">{allergens === undefined ? "Allergen details unavailable" : allergens.length ? `Listed allergens: ${allergens.join(", ")}` : "No listed allergens"}</div>
    <button className="catalogue-action" onClick={onSelect}>Select this dish <span aria-hidden="true">→</span></button>
  </article>;
}

function CatalogueResults({ options, restaurants, onDishSelect, onRestaurantSelect }: { options?: CatalogueOption[]; restaurants?: RestaurantOption[]; onDishSelect: (dish: CatalogueOption) => void; onRestaurantSelect: (restaurant: RestaurantOption) => void }) {
  if (!options?.length && !restaurants?.length) return null;
  return <section className="catalogue-results" aria-label="Catalogue results">
    {restaurants?.map((restaurant) => <RestaurantResultCard key={restaurant.id} restaurant={restaurant} onSelect={() => onRestaurantSelect(restaurant)} />)}
    {options?.map((dish) => <DishResultCard key={dish.dishId} dish={dish} onSelect={() => onDishSelect(dish)} />)}
  </section>;
}

function CartItemRow({ item, onQuantity }: { item: CartItem; onQuantity: (dishId: string, quantity: number) => void }) {
  return <div className="cart-item" key={item.dishId}><div className="dish-mark">{item.dish.veg_type === "veg" ? "◉" : item.dish.veg_type === "egg" ? "◌" : "●"}</div><div className="cart-item-detail"><b>{item.dish.name}</b><small>{money(item.dish.price)} each</small><div className="quantity-control"><button onClick={() => onQuantity(item.dishId, item.quantity - 1)} aria-label={`Decrease ${item.dish.name} quantity`}>−</button><span>{item.quantity}</span><button onClick={() => onQuantity(item.dishId, item.quantity + 1)} aria-label={`Increase ${item.dish.name} quantity`}>＋</button></div></div><strong>{money(item.lineTotal)}</strong></div>;
}

function ThinkingIndicator({ traces }: { traces: Trace[] }) {
  const activity = [...traces].reverse().find((trace) => trace.status === "started");
  const label = activity?.name === "search_restaurants" ? "Searching restaurants…" : activity?.name === "search_dishes" ? "Searching dishes…" : activity?.name === "get_menu" ? "Loading the menu…" : "Genie is thinking…";
  return <span className="thinking-indicator" role="status"><i/><i/><i/> <span>{label}</span></span>;
}

function OrderPreviewCard({ preview, budget, busy, onEdit, onConfirm }: { preview: Preview; budget: number; busy: boolean; onEdit: () => void; onConfirm: () => void }) {
  return <section className="preview-card" aria-label="Order preview"><div className="preview-head"><div><span className="section-kicker">YOUR ORDER PREVIEW</span><h3>One last look.</h3></div><span className="preview-valid">Expires in 10 min</span></div><div className="preview-restaurant">{preview.restaurant?.name || "Selected restaurant"} <span>{preview.etaMinutes != null ? `· ${preview.etaMinutes} min` : ""}</span></div>{preview.items?.map((item) => <div className="preview-line" key={item.dishId}><span>{item.quantity} × {item.dish?.name || item.dishId}</span><b>{money(item.lineTotal || item.dish.price * item.quantity)}</b></div>)}<div className="preview-total"><span>Total</span><b>{money(preview.total)}</b></div>{(preview.requiresBudgetConfirmation || preview.requiresHighValueConfirmation) && <div className="approval-warning">{preview.requiresBudgetConfirmation && <p>This is above your default budget of {money(budget)}.</p>}{preview.requiresHighValueConfirmation && <p>This order is above ₹2,000 and needs an additional explicit approval.</p>}</div>}<div className="preview-actions"><button className="subtle-button" onClick={onEdit}>I’ll edit my cart</button><button className="primary-button" onClick={onConfirm} disabled={busy}>Confirm and place <Icon>↗</Icon></button></div></section>;
}

async function apiRequest<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${API}${path}`, { ...init, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem("twiggy_token") || "");
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [page, setPage] = useState<"home" | "chat">("home");
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"demo" | "signup" | "login">("demo");
  const [featured, setFeatured] = useState<{ restaurants: Restaurant[]; dishes: Array<Dish & { restaurant: Restaurant }> }>({ restaurants: [], dishes: [] });
  const [messages, setMessages] = useState<Message[]>([{ role: "assistant", text: "Hey there! I'm Genie. Tell me what you're craving and I'll find something that fits." }]);
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<Cart>({ items: [], total: 0 });
  const [traces, setTraces] = useState<Trace[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [rateLimitRetrySeconds, setRateLimitRetrySeconds] = useState<number | null>(null);
  useEffect(() => {
    if (rateLimitRetrySeconds == null || rateLimitRetrySeconds <= 0) return;
    const timer = window.setTimeout(() => setRateLimitRetrySeconds((current) => current && current > 0 ? current - 1 : null), 1000);
    return () => window.clearTimeout(timer);
  }, [rateLimitRetrySeconds]);
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "" });
  const [expandedOrders, setExpandedOrders] = useState(false);

  const hasSession = Boolean(token && user);

  const refreshCart = useCallback(async (activeToken = token) => {
    if (!activeToken) return;
    try { setCart(await apiRequest<Cart>("/cart", activeToken)); } catch (error) { setNotice((error as Error).message); }
  }, [token]);

  const refreshOrders = useCallback(async (activeToken = token) => {
    if (!activeToken) return;
    try { setOrders(await apiRequest<Order[]>("/orders", activeToken)); } catch { /* tracking refresh is best-effort */ }
  }, [token]);

  useEffect(() => {
    apiRequest<typeof featured>("/featured").then(setFeatured).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await apiRequest<{ id: string; name: string; email: string; profile: Profile }>("/profile", token);
        if (cancelled) return;
        setUser(result);
        setProfile({ ...initialProfile, ...result.profile });
        setPage("chat");
        await refreshCart(token);
        await refreshOrders(token);
      } catch {
        sessionStorage.removeItem("twiggy_token");
        if (!cancelled) { setToken(""); setUser(null); }
      }
    })();
    return () => { cancelled = true; };
  }, [token, refreshCart, refreshOrders]);

  useEffect(() => {
    if (!token || page !== "chat") return;
    const timer = window.setInterval(() => refreshOrders(token), 12_000);
    return () => window.clearInterval(timer);
  }, [token, page, refreshOrders]);

  const completeAuth = (result: { token: string; user?: User }) => {
    sessionStorage.setItem("twiggy_token", result.token);
    setToken(result.token);
    setAuthOpen(false);
    setNotice("You're in. Let's find something delicious.");
    if (result.user) { setUser(result.user); setProfile({ ...initialProfile, ...result.user.profile }); setPage("chat"); }
  };

  const submitAuth = async () => {
    setBusy(true); setNotice("");
    try {
      if (authMode === "demo") {
        const result = await apiRequest<{ token: string }>("/eval/token", undefined, { method: "POST", body: JSON.stringify(profile) });
        completeAuth(result);
      } else if (authMode === "signup") {
        const result = await apiRequest<{ token: string; user: User }>("/auth/signup", undefined, { method: "POST", body: JSON.stringify({ ...authForm, profile }) });
        completeAuth(result);
      } else {
        const result = await apiRequest<{ token: string; user: User }>("/auth/login", undefined, { method: "POST", body: JSON.stringify({ email: authForm.email, password: authForm.password }) });
        completeAuth(result);
      }
    } catch (error) { setNotice((error as Error).message); }
    finally { setBusy(false); }
  };

  const signOut = async () => {
    try { await apiRequest("/auth/logout", token, { method: "POST" }); } catch { /* session may already be expired */ }
    sessionStorage.removeItem("twiggy_token");
    setToken(""); setUser(null); setCart({ items: [], total: 0 }); setOrders([]); setPreview(null); setPage("home");
    setMessages([{ role: "assistant", text: "Hey there! I'm Genie. Tell me what you're craving and I'll find something that fits." }]);
  };

  const sendMessage = async (raw: string) => {
    const text = raw.trim();
    if (!text || !token || busy) return;
    setMessages((current) => [...current, { role: "user", text }, { role: "assistant", text: "" }]);
    setInput(""); setBusy(true); setNotice(""); setTraces([]);
    try {
      const response = await fetch(`${API}/genie/chat/stream`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ message: text, requestId: crypto.randomUUID() })
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Genie request failed (${response.status})`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const processBlock = (block: string) => {
        const lines = block.split("\n");
        const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
        const dataLine = lines.find((line) => line.startsWith("data:"))?.slice(5).trim();
        if (!eventName || !dataLine) return;
        let payload: any;
        try { payload = JSON.parse(dataLine); } catch { return; }
        if (eventName === "assistant_message_delta") {
          setMessages((current) => { const next = [...current]; const last = next[next.length - 1]; if (last?.role === "assistant") next[next.length - 1] = { ...last, text: last.text + (payload.text || "") }; return next; });
        } else if (eventName === "tool_call_started") {
          setTraces((current) => [...current, { name: payload.name, status: "started" }]);
        } else if (eventName === "tool_call_completed") {
          setTraces((current) => { const next = [...current]; const index = next.map((item) => item.name).lastIndexOf(payload.name); if (index >= 0) next[index] = { ...next[index], status: "completed", summary: JSON.stringify(payload.result).slice(0, 220) }; return next; });
        } else if (eventName === "tool_call_failed") {
          setTraces((current) => { const next = [...current]; const index = next.map((item) => item.name).lastIndexOf(payload.name); if (index >= 0) next[index] = { ...next[index], status: "failed", summary: payload.error }; else next.push({ name: payload.name, status: "failed", summary: payload.error }); return next; });
        } else if (eventName === "cart_updated") {
          refreshCart();
        } else if (eventName === "order_preview") {
          if (payload.confirmationId) setPreview(payload as Preview);
        } else if (eventName === "order_placed") {
          setPreview(null); setNotice(`Order ${payload.id} has been placed.`); refreshOrders(); refreshCart();
        } else if (eventName === "done") {
          setMessages((current) => { const next = [...current]; const last = next[next.length - 1]; if (last?.role === "assistant") next[next.length - 1] = { ...last, text: last.text || payload.reply || "", options: payload.options ?? last.options ?? [], restaurants: payload.restaurants ?? last.restaurants }; return next; });
          refreshCart(); refreshOrders();
        } else if (eventName === "error") {
          const friendlyError = payload.status === 429 ? "Genie is temporarily rate-limited. Your cart and selections are safe; try again shortly." : "Genie couldn't finish that request. Please try again.";
          setMessages((current) => { const next = [...current]; const last = next[next.length - 1]; if (last?.role === "assistant") next[next.length - 1] = { ...last, text: friendlyError, isError: true }; return next; });
          if (payload.status === 429) setRateLimitRetrySeconds(Number(payload.retryAfterSeconds || 30));
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() || "";
        blocks.forEach(processBlock);
      }
      if (buffer.trim()) processBlock(buffer);
    } catch (error) {
      setMessages((current) => { const next = [...current]; const last = next[next.length - 1]; const safeMessage = (error as Error).message.slice(0, 240); if (last?.role === "assistant" && !last.text) next[next.length - 1] = { ...last, text: safeMessage, isError: true }; else next.push({ role: "assistant", text: safeMessage, isError: true }); return next; });
    } finally { setBusy(false); }
  };

  const updateQuantity = async (dishId: string, quantity: number) => {
    try { setCart(await apiRequest<Cart>(`/cart/items/${dishId}`, token, { method: "PATCH", body: JSON.stringify({ quantity }) })); setPreview(null); }
    catch (error) { setNotice((error as Error).message); }
  };

  const reviewCart = () => sendMessage("Please review my current cart, validate everything and prepare the complete order preview. Do not place the order yet.");
  const confirmPreview = () => {
    if (!preview) return;
    let approval = "Yes, please place the order.";
    if (preview.requiresBudgetConfirmation || preview.requiresHighValueConfirmation) approval = `Yes, I explicitly approve this order total of ${money(preview.total)}${preview.requiresBudgetConfirmation ? " even though it exceeds my default budget" : ""}${preview.requiresHighValueConfirmation ? " and I approve the order above ₹2,000" : ""}. Please place it now.`;
    setPreview(null);
    void sendMessage(approval);
  };

  const updateProfile = async () => {
    try {
      const result = await apiRequest<{ profile: Profile }>("/profile", token, { method: "PUT", body: JSON.stringify(profile) });
      setProfile({ ...initialProfile, ...result.profile });
      if (user) setUser({ ...user, profile: result.profile });
      setProfileOpen(false); setNotice("Your preferences have been updated.");
      setCart({ items: [], total: 0 }); await refreshCart();
    } catch (error) { setNotice((error as Error).message); }
  };

  const activeOrders = useMemo(() => orders.filter((order) => !["DELIVERED", "CANCELLED"].includes(order.status)), [orders]);

  if (page === "home" || !hasSession) {
    return <div className="landing-shell">
      <nav className="landing-nav wrap">
        <button className="wordmark" onClick={() => setPage("home")}><span className="brand-leaf">✳</span> twiggy<span>genie</span></button>
        <div className="nav-links"><a href="#how">How it works</a><a href="#discover">Discover</a><button className="nav-signin" onClick={() => { setAuthMode("login"); setAuthOpen(true); }}>Sign in</button><button className="nav-cta" onClick={() => { setAuthMode("demo"); setAuthOpen(true); }}>Start ordering <Icon>↗</Icon></button></div>
      </nav>
      <main>
        <section className="hero wrap">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot"/> YOUR CRAVINGS, UNDERSTOOD</div>
            <h1>Good food.<br/><em>Less thinking.</em></h1>
            <p className="hero-lede">Tell Genie what you're in the mood for. It finds the right food, remembers what matters, and gets your order ready — all through a conversation.</p>
            <div className="hero-actions"><button className="primary-button" onClick={() => { setAuthMode("demo"); setAuthOpen(true); }}>Meet your Genie <Icon>↗</Icon></button><a href="#how" className="text-link">See how it works <span>↓</span></a></div>
            <div className="hero-proof"><div className="avatar-stack"><span>🥗</span><span>🍜</span><span>🍱</span></div><div><strong>Made around your preferences</strong><small>Diet, allergies, budget and delivery time.</small></div></div>
          </div>
          <div className="hero-visual">
            <div className="hero-glow"/>
            <div className="hero-image hero-image-main"><img src={foodPhotos[0]} alt="Fresh colourful meal bowl"/><span className="image-tag">A little of everything</span></div>
            <div className="hero-image hero-image-small"><img src={foodPhotos[2]} alt="Freshly prepared burger"/></div>
            <div className="floating-note note-top"><span>✦</span><div><b>Peanut-free?</b><small>Already on it.</small></div></div>
            <div className="floating-note note-bottom"><span className="note-clock">◷</span><div><b>Arrives in 28 min</b><small>Estimated delivery</small></div></div>
            <div className="hero-stamp">made<br/>for your<br/><i>kind of hungry</i></div>
          </div>
        </section>
        <section className="ticker"><div className="ticker-track"><span>YOUR DIET, YOUR RULES</span><b>✳</b><span>ORDER BY CONVERSATION</span><b>✳</b><span>NO GUESSWORK</span><b>✳</b><span>YOUR DIET, YOUR RULES</span><b>✳</b><span>ORDER BY CONVERSATION</span></div></section>
        <section className="how-section wrap" id="how">
          <div className="section-kicker">THE GENIE WAY</div><div className="section-heading"><h2>From craving to<br/><em>cart, naturally.</em></h2><p>No endless filters. No second-guessing ingredients. Just tell Genie what you want, and stay in control at every step.</p></div>
          <div className="steps-grid"><article className="step-card"><span className="step-number">01</span><div className="step-illustration chat-illustration"><span>“Something spicy, under ₹300…”</span><i>✦</i></div><h3>Say what you're craving</h3><p>Talk like you talk. Genie understands the details, even the ones you don't want to repeat.</p></article><article className="step-card"><span className="step-number">02</span><div className="step-illustration filter-illustration"><div><b>✓</b> Vegetarian</div><div><b>✓</b> No peanuts</div><div><b>✓</b> Under ₹300</div></div><h3>Get picks that fit</h3><p>Your preferences and restrictions are checked before anything reaches your cart.</p></article><article className="step-card"><span className="step-number">03</span><div className="step-illustration order-illustration"><div className="mini-order"><span>Order preview</span><b>₹268</b><small>Ready when you are</small><div className="mini-progress"/></div></div><h3>You stay in control</h3><p>Review the cart, see the total, and give the final yes before an order is placed.</p></article></div>
        </section>
        <section className="discover-section" id="discover"><div className="wrap"><div className="discover-top"><div><div className="section-kicker">A TASTE OF WHAT'S OUT THERE</div><h2>Find your next<br/><em>favourite bite.</em></h2></div><button className="outline-button" onClick={() => { setAuthMode("demo"); setAuthOpen(true); }}>Explore with Genie <Icon>↗</Icon></button></div><div className="discover-grid">{featured.dishes.slice(0, 4).map((dish, index) => <article className="food-card" key={dish.id}><div className="food-card-image"><img src={foodPhotos[index % foodPhotos.length]} alt={dish.name}/><span className="food-price">{money(dish.price)}</span></div><div className="food-card-info"><div><h3>{dish.name}</h3><p>{dish.restaurant.name} · {dish.restaurant.cuisine}</p></div><span className="food-rating">★ {dish.rating.toFixed(1)}</span></div></article>)}</div><p className="dataset-note">Menu examples from the Twiggy restaurant catalogue. Final recommendations depend on your profile and availability.</p></div></section>
        <section className="closing-cta wrap"><div><span className="section-kicker">READY WHEN YOU ARE</span><h2>Let's make the<br/><em>next meal easy.</em></h2></div><button className="primary-button" onClick={() => { setAuthMode("demo"); setAuthOpen(true); }}>Start a conversation <Icon>↗</Icon></button><span className="closing-spark">✳</span></section>
      </main>
      <footer className="landing-footer wrap"><button className="wordmark"><span className="brand-leaf">✳</span> twiggy<span>genie</span></button><small>Good food, on your terms. © 2026 Twiggy Genie.</small><div><a href="#how">How it works</a><a href="#discover">Discover</a></div></footer>
      {authOpen && <div className="modal-backdrop" onClick={() => setAuthOpen(false)}><section className="auth-modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setAuthOpen(false)}>×</button><span className="section-kicker">YOUR TABLE IS WAITING</span><h2>{authMode === "login" ? "Welcome back." : authMode === "signup" ? "Let's get you set up." : "A few details first."}</h2><div className="auth-tabs"><button className={authMode === "demo" ? "active" : ""} onClick={() => setAuthMode("demo")}>Try Genie</button><button className={authMode === "signup" ? "active" : ""} onClick={() => setAuthMode("signup")}>Create account</button><button className={authMode === "login" ? "active" : ""} onClick={() => setAuthMode("login")}>Sign in</button></div>
        {authMode !== "demo" && <><label className="field-label">{authMode === "signup" ? "Your name" : "Email"}</label>{authMode === "signup" && <input className="form-input" value={authForm.name} onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })} placeholder="Name"/>}<label className="field-label">Email address</label><input className="form-input" type="email" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} placeholder="you@example.com"/><label className="field-label">Password</label><input className="form-input" type="password" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} placeholder={authMode === "signup" ? "At least 8 characters" : "Your password"}/></>}
        {authMode !== "login" && <><div className="form-grid"><div><label className="field-label">Diet preference</label><select className="form-input" value={profile.diet} onChange={(e) => setProfile({ ...profile, diet: e.target.value as Diet })}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></div><div><label className="field-label">Your city</label><select className="form-input" value={profile.city} onChange={(e) => setProfile({ ...profile, city: e.target.value })}>{cities.map((city) => <option key={city}>{city}</option>)}</select></div></div><label className="field-label">Allergens to avoid</label><div className="allergen-pills">{allergenOptions.map((allergen) => <button key={allergen} className={profile.allergens.includes(allergen) ? "selected" : ""} onClick={() => setProfile({ ...profile, allergens: profile.allergens.includes(allergen) ? profile.allergens.filter((item) => item !== allergen) : [...profile.allergens, allergen] })}>{allergen.replace("_", " ")}</button>)}</div><label className="field-label">Default budget</label><div className="budget-control"><input type="range" min="150" max="2000" step="50" value={profile.budget} onChange={(e) => setProfile({ ...profile, budget: Number(e.target.value) })}/><b>{money(profile.budget)}</b></div></>}
        {notice && <p className="form-notice">{notice}</p>}<button className="primary-button auth-submit" onClick={submitAuth} disabled={busy}>{busy ? "One moment…" : authMode === "login" ? "Sign in" : authMode === "signup" ? "Create my account" : "Start with this profile"} <Icon>↗</Icon></button><p className="modal-footnote">Your dietary preferences and declared allergens are used to filter food choices.</p>
      </section></div>}
    </div>;
  }

  return <div className="workspace-shell">
    <header className="workspace-header"><button className="wordmark" onClick={() => setPage("home")}><span className="brand-leaf">✳</span> twiggy<span>genie</span></button><div className="workspace-location"><Icon>⌖</Icon><div><small>DELIVERING TO</small><b>{profile.address || profile.city}</b></div><button onClick={() => setProfileOpen(true)}>Change</button></div><div className="workspace-actions"><button className="icon-button" onClick={() => setProfileOpen(true)} title="Preferences">☷</button><button className="user-chip" onClick={() => setProfileOpen(true)}><span>{(user?.name || "G").slice(0, 1).toUpperCase()}</span>{user?.name || "Guest"}</button><button className="signout-button" onClick={signOut}>Sign out</button></div></header>
    <div className="workspace-body"><aside className="workspace-sidebar"><button className="sidebar-active"><Icon>✦</Icon> Genie chat</button><button onClick={() => setExpandedOrders(!expandedOrders)}><Icon>◷</Icon> Your orders <span>{orders.length}</span></button><div className="sidebar-bottom"><div className="profile-mini"><div className="profile-mini-icon">✳</div><div><b>Your food profile</b><small>{profile.diet} · {profile.city}</small></div><button onClick={() => setProfileOpen(true)}>↗</button></div><div className="safe-note"><span>✓</span><div><b>Your rules, respected</b><small>Diet and allergen checks run before checkout.</small></div></div></div></aside>
      <main className="chat-workspace"><div className="chat-heading"><div><div className="online-label"><span/> GENIE IS READY</div><h1>What's on your mind{user?.name ? `, ${user.name.split(" ")[0]}` : ""}?</h1><p>Tell me what you're craving. I'll take it from there.</p></div><button className="new-chat-button" onClick={async () => { try { await apiRequest("/genie/reset", token, { method: "POST" }); } catch { /* UI can still start a new local thread */ } setMessages([{ role: "assistant", text: "Fresh start. What sounds good today?" }]); setTraces([]); setPreview(null); }}>＋ New chat</button></div>
        <div className="conversation-panel"><div className="message-list">{messages.map((message, index) => <div className={`message-row ${message.role}`} key={index}><div className="message-avatar">{message.role === "assistant" ? "✳" : (user?.name || "Y").slice(0, 1).toUpperCase()}</div><div className="message-content"><div className="message-author">{message.role === "assistant" ? "Genie" : "You"}</div><div className={`message-bubble${message.isError ? " message-error" : ""}`}>{message.text ? <MarkdownMessage text={message.text}/> : <ThinkingIndicator traces={traces}/>}</div><CatalogueResults options={message.options} restaurants={message.restaurants} onDishSelect={(dish) => void sendMessage(`Add ${dish.dishId}`)} onRestaurantSelect={(restaurant) => void sendMessage(restaurant.name)}/></div></div>)}
          {preview && <OrderPreviewCard preview={preview} budget={profile.budget} busy={busy} onEdit={() => setPreview(null)} onConfirm={confirmPreview}/>}
        </div></div>
        {traces.length > 0 && <div className="tool-trace"><div className="trace-heading"><span>✳</span> GENIE ACTIVITY <small>Live tool calls</small></div><div className="trace-list">{traces.map((trace, index) => <div className="trace-item" key={`${trace.name}-${index}`}><span className={`trace-status ${trace.status}`}>{trace.status === "completed" ? "✓" : trace.status === "failed" ? "×" : "·"}</span><code>{trace.name}</code><small>{trace.status === "started" ? "Working" : trace.status}</small></div>)}</div></div>}
        <div className="composer-wrap">{rateLimitRetrySeconds != null && rateLimitRetrySeconds > 0 ? <div className="composer-caption">Provider rate limit: retry available in {rateLimitRetrySeconds}s.</div> : null}<div className="suggestion-row"><button onClick={() => setInput("Something spicy and vegetarian under ₹300")}>🌶 Something spicy</button><button onClick={() => setInput("Find me a Jain-friendly meal")}>🌿 Jain-friendly</button><button onClick={() => setInput("What can I get delivered in 30 minutes?")}>◷ Under 30 min</button></div><form className="composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(input); }}><input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Tell Genie what you're craving…" disabled={busy}/><span className="composer-hint">↵</span><button disabled={busy || !input.trim()}>{busy ? <span className="spinner"/> : <Icon>↑</Icon>}</button></form><div className="composer-caption">Genie checks your preferences before adding anything. You'll always approve the order.</div></div>
      </main>
      <aside className="cart-sidebar"><div className="cart-title"><div><span className="section-kicker">THE GOOD STUFF</span><h2>Your cart <span>{cart.items.length}</span></h2></div><div className="bag-icon">⌑</div></div>{cart.restaurant && <div className="cart-restaurant"><span className="restaurant-avatar">{cart.restaurant.name.slice(0, 1)}</span><div><b>{cart.restaurant.name}</b><small>{cart.restaurant.cuisine}</small></div><span className="open-pill">Open</span></div>}
        <div className="cart-items">{cart.items.length ? cart.items.map((item) => <CartItemRow key={item.dishId} item={item} onQuantity={updateQuantity}/>) : <div className="empty-cart"><div className="empty-plate">✳</div><b>Your cart is taking a nap.</b><p>Tell Genie what you're in the mood for and we'll find something good.</p><button onClick={() => setInput("Find something delicious for me")}>Find something <Icon>↗</Icon></button></div>}</div>
        <div className="cart-footer"><div className="cart-meta"><span>Subtotal</span><b>{money(cart.total)}</b></div><div className="cart-meta"><span>Delivery estimate</span><b>{cart.etaMinutes ? `${cart.etaMinutes} min` : "—"}</b></div><div className="cart-total"><span>Total</span><b>{money(cart.total)}</b></div><button className="checkout-button" disabled={!cart.items.length || busy} onClick={reviewCart}>Review order <Icon>↗</Icon></button><small className="checkout-note">Nothing is ordered until you confirm.</small></div>
        {activeOrders.length > 0 && <div className="active-order-card"><div className="active-order-top"><span className="section-kicker">ON ITS WAY</span><span className="live-dot"/></div>{activeOrders.slice(0, 1).map((order) => <div key={order.id}><b>{order.restaurantName || "Your order"}</b><small>{order.id}</small><div className="order-status-pill">{order.status.replaceAll("_", " ")}</div></div>)}</div>}
        <button className="order-history-link" onClick={() => setExpandedOrders(!expandedOrders)}>View order history <Icon>↗</Icon></button>
      </aside></div>
    {expandedOrders && <div className="drawer-backdrop" onClick={() => setExpandedOrders(false)}><section className="orders-drawer" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setExpandedOrders(false)}>×</button><span className="section-kicker">YOUR TABLE, YOUR HISTORY</span><h2>Orders</h2>{orders.length ? orders.map((order) => <article className="order-history-item" key={order.id}><div><b>{order.restaurantName || "Twiggy order"}</b><small>{order.id} · {money(order.total)}</small></div><span className="order-status-pill">{order.status.replaceAll("_", " ")}</span>{["PLACED", "ACCEPTED"].includes(order.status) && <button className="cancel-order" onClick={async () => { try { await apiRequest(`/orders/${order.id}/cancel`, token, { method: "POST" }); await refreshOrders(); } catch (error) { setNotice((error as Error).message); } }}>Cancel</button>}</article>) : <p className="empty-history">No orders yet. Your first good meal is waiting.</p>}</section></div>}
    {profileOpen && <div className="modal-backdrop" onClick={() => setProfileOpen(false)}><section className="auth-modal profile-modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setProfileOpen(false)}>×</button><span className="section-kicker">A LITTLE ABOUT YOUR TASTE</span><h2>Your preferences.</h2><label className="field-label">Diet preference</label><select className="form-input" value={profile.diet} onChange={(e) => setProfile({ ...profile, diet: e.target.value as Diet })}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select><label className="field-label">City</label><select className="form-input" value={profile.city} onChange={(e) => setProfile({ ...profile, city: e.target.value })}>{cities.map((city) => <option key={city}>{city}</option>)}</select><label className="field-label">Delivery address</label><input className="form-input" value={profile.address} onChange={(e) => setProfile({ ...profile, address: e.target.value })} placeholder="Add your delivery address"/><label className="field-label">Allergens to avoid</label><div className="allergen-pills">{allergenOptions.map((allergen) => <button key={allergen} className={profile.allergens.includes(allergen) ? "selected" : ""} onClick={() => setProfile({ ...profile, allergens: profile.allergens.includes(allergen) ? profile.allergens.filter((item) => item !== allergen) : [...profile.allergens, allergen] })}>{allergen.replace("_", " ")}</button>)}</div><label className="field-label">Default budget</label><div className="budget-control"><input type="range" min="150" max="2000" step="50" value={profile.budget} onChange={(e) => setProfile({ ...profile, budget: Number(e.target.value) })}/><b>{money(profile.budget)}</b></div><button className="primary-button auth-submit" onClick={updateProfile}>Save preferences <Icon>↗</Icon></button></section></div>}
    {notice && <button className="toast" onClick={() => setNotice("")}>{notice}<span>×</span></button>}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
