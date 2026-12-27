import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env");
const values = {};

if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[match[1]] = value;
  }
}
Object.assign(values, process.env);

const errors = [];
const warnings = [];
const required = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL"];
const isPlaceholder = (value) => /(?:replace-with|your[_-]|placeholder|example|changeme|<[^>]+>)/i.test(value);

for (const name of required) {
  const value = String(values[name] ?? "").trim();
  if (!value) {
    errors.push(`${name} is missing or empty.`);
    continue;
  }
  if (isPlaceholder(value)) errors.push(`${name} still contains a placeholder.`);
}

function checkDatabaseUrl(name, shouldBePooled) {
  const value = String(values[name] ?? "").trim();
  if (!value || isPlaceholder(value)) return;
  let url;
  try { url = new URL(value); }
  catch { errors.push(`${name} must be a valid PostgreSQL URL.`); return; }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") errors.push(`${name} must use postgres:// or postgresql://.`);
  if (!url.hostname) errors.push(`${name} must include a database hostname.`);
  if (/\.neon\.tech$/i.test(url.hostname)) {
    const pooled = /-pooler\./i.test(url.hostname);
    if (pooled !== shouldBePooled) errors.push(`${name} must use a ${shouldBePooled ? "pooled" : "direct/unpooled"} Neon hostname.`);
  }
}

checkDatabaseUrl("DATABASE_URL", true);
checkDatabaseUrl("DATABASE_URL_UNPOOLED", false);

const transitionDelaySeconds = Number(values.ORDER_TRANSITION_DELAY_SECONDS || 45);
if (!Number.isFinite(transitionDelaySeconds) || transitionDelaySeconds < 1) errors.push("ORDER_TRANSITION_DELAY_SECONDS must be a positive number.");

for (const name of ["LLM_BASE_URL"]) {
  const value = String(values[name] ?? "").trim();
  if (!value || isPlaceholder(value)) continue;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") errors.push(`${name} must be an HTTP(S) URL.`);
  } catch { errors.push(`${name} must be a valid HTTP(S) URL.`); }
}

for (const name of ["NEON_BRANCH", "NEON_BRANCH_ID", "NEON_FUNCTION_HOST_SUFFIX", "NEON_HOST_IP"]) {
  if (String(values[name] ?? "").trim()) warnings.push(`${name} is set but is not used by this backend; remove legacy Neon/DNS workaround settings if no external tool needs them.`);
}

if (errors.length) {
  console.error("Environment validation failed:");
  for (const error of errors) console.error(`- ${error}`);
  for (const warning of warnings) console.warn(`Warning: ${warning}`);
  process.exitCode = 1;
} else {
  console.log("Environment configuration is internally consistent.");
  console.log("API database: DATABASE_URL; migration and seed database: DATABASE_URL_UNPOOLED.");
  console.log("Groq settings: required server-side LLM_API_KEY, LLM_BASE_URL and LLM_MODEL are present.");
  for (const warning of warnings) console.warn(`Warning: ${warning}`);
}
