import { getPublicConfig } from "./api.js";
import {
  CARRIER_CODE_RE,
  CURRENCY_RE,
  DEFAULT_CARD_CODE,
  HEX_COLOR_RE,
  MAX_DECIMALS,
  PRIORITY_CODE,
  PROTECTION_CODE,
  RADIUS_MAX,
  RADIUS_MIN,
  RATE_MAX,
  RATE_MIN,
  ROUNDING_MODES,
  TEXT_LIMITS,
  TIP_CODE_PREFIX,
} from "./constants.js";
import { cleanLabel } from "./format.js";
import { readImage } from "./image.js";

const isMinor = (value) => Number.isInteger(value) && value >= 0;

// The carrier code is used as a cart product code, so it is never taken on trust: it must be on the whitelist,
// be exactly the code of its own kind, and be unique. Anything else is dropped (the item is not offered).
function validCode(carrier, expected) {
  if (!carrier || typeof carrier.code !== "string" || !CARRIER_CODE_RE.test(carrier.code)) return null;
  return carrier.code === expected ? carrier.code : null;
}

// Adds the optional item image (validated, see readImage); without a valid one the item keeps its old shape.
function withImage(item, carrier) {
  const image = readImage(carrier.image);
  return image ? { ...item, image } : item;
}

function readService(setting, carrier, expected) {
  if (!setting || setting.enabled !== true || !isMinor(setting.price)) return null;
  const code = validCode(carrier, expected);
  return code ? withImage({ code, price: setting.price }, carrier) : null;
}

function readGift(setting, carrier) {
  const service = readService(setting, carrier, DEFAULT_CARD_CODE);
  if (!service || !Number.isInteger(setting.maxLength) || setting.maxLength < 1 || setting.maxLength > 250) return null;
  return { ...service, maxLength: setting.maxLength, allowMultiple: setting.allowMultiple === true };
}

function readTips(list, used) {
  const tips = [];
  for (const tip of Array.isArray(list) ? list : []) {
    if (!tip || !Number.isInteger(tip.amount) || tip.amount <= 0) continue;
    const code = validCode(tip, `${TIP_CODE_PREFIX}${tip.amount}`);
    if (!code || used.has(code)) continue;
    used.add(code);
    tips.push(withImage({ amount: tip.amount, code }, tip));
  }
  return tips.sort((a, b) => a.amount - b.amount);
}

// Keeps a single-use service only when its code was not claimed by another item.
function unique(service, used) {
  if (!service || used.has(service.code)) return null;
  used.add(service.code);
  return service;
}

// Keeps only values that are safe to put into CSS custom properties: #rrggbb colours and an integer radius.
function readAppearance(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of ["accentColor", "borderColor"]) {
    if (typeof raw[key] === "string" && HEX_COLOR_RE.test(raw[key])) out[key] = raw[key].toLowerCase();
  }
  if (Number.isInteger(raw.borderRadius) && raw.borderRadius >= RADIUS_MIN && raw.borderRadius <= RADIUS_MAX) {
    out.borderRadius = raw.borderRadius;
  }
  return out;
}

// Whitelisted keys only, each a clean non-empty string within its limit (shown with textContent, never as HTML).
function readTexts(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of Object.keys(TEXT_LIMITS)) {
    const text = cleanLabel(raw[key], TEXT_LIMITS[key]);
    if (text) out[key] = text;
  }
  return out;
}

// A currency code: three letters, upper-cased (lower case is accepted), otherwise null.
function readCurrencyCode(raw) {
  if (typeof raw !== "string") return null;
  const code = raw.toUpperCase();
  return CURRENCY_RE.test(code) ? code : null;
}

function readRate(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const { rate, decimals, rounding } = entry;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < RATE_MIN || rate > RATE_MAX) return null;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) return null;
  return { rate, decimals, rounding: ROUNDING_MODES.includes(rounding) ? rounding : "math" };
}

// Multishop: exchange data for the other currencies of the project, keyed by currency code (upper-cased like the base
// currency). Without a known base currency a rate means nothing, so the map stays empty. A store whose currency has no
// valid entry does not show the block, so a doubtful entry is dropped rather than repaired: a code that appears twice
// (e.g. "eur" and "EUR") is ambiguous and dropped entirely.
function readCurrencies(raw, base) {
  const out = new Map();
  if (!base || !raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const seen = new Set();
  for (const key of Object.keys(raw)) {
    const code = readCurrencyCode(key);
    if (!code || code === base) continue;
    if (seen.has(code)) {
      out.delete(code);
      continue;
    }
    seen.add(code);
    const entry = readRate(raw[key]);
    if (entry) out.set(code, entry);
  }
  return out;
}

// Validates the public config. Only carriers that the backend reports as ready are offered.
// Returns null when the add-on is inactive, the shape is unexpected or nothing would be shown.
export function normalizeConfig(raw) {
  if (!raw || raw.active !== true || raw.priceUnit !== "minor") return null;
  const carriers = raw.carriers;
  if (!carriers || typeof carriers !== "object") return null;
  const used = new Set();
  const tips = readTips(carriers.tips, used);
  // Older backends send only `currency` (or nothing): then there are no other currencies (see createPricing).
  const baseCurrency = readCurrencyCode(raw.baseCurrency) || readCurrencyCode(raw.currency);
  const config = {
    baseCurrency,
    currencies: readCurrencies(raw.currencies, baseCurrency),
    tips,
    parcelProtection: unique(readService(raw.parcelProtection, carriers.parcelProtection, PROTECTION_CODE), used),
    priorityShipping: unique(readService(raw.priorityShipping, carriers.priorityShipping, PRIORITY_CODE), used),
    giftCard: unique(readGift(raw.giftCard, carriers.giftCard), used),
    // Optional (older backends do not send them): customisation of the look and the texts.
    appearance: readAppearance(raw.appearance),
    texts: readTexts(raw.texts),
  };
  const empty = tips.length === 0 && !config.parcelProtection && !config.priorityShipping && !config.giftCard;
  return empty ? null : config;
}

// Never throws: any failure means "do not show the block". `scope` selects the store (see getPublicConfig).
export async function loadConfig(eshopId, scope, options) {
  try {
    return normalizeConfig(await getPublicConfig(eshopId, scope, options));
  } catch {
    return null;
  }
}
