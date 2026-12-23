import { SUPPORTED_LANGUAGES } from "./constants.js";
import { formatAmount, formatPrice } from "./format.js";

const ROUNDERS = { up: Math.ceil, down: Math.floor };

// Base-currency minor units -> amount in another currency (major units), the way Shoptet converts the carrier prices:
// base / rate, rounded to `decimals` places ("up" = ceil, "down" = floor, "math" and anything else = half-up).
// `rate` is base units per 1 unit of the other currency: 1000 (10 CZK) at 24.5 CZK/EUR with 2 decimals -> 0.41.
export function convertPrice(minor, rate, decimals, rounding) {
  const factor = 10 ** decimals;
  // Float noise (40.99999999 for an exact 41) must not move ceil/floor to the next unit, so round to 6 places first.
  const scaled = Math.round((minor / 100 / rate) * factor * 1e6) / 1e6;
  return (ROUNDERS[rounding] || Math.round)(scaled) / factor;
}

function basePricing(currency, language) {
  return {
    converted: false,
    amount: (minor) => minor / 100,
    format: (minor) => formatPrice(minor, currency, language),
    // Shoptet charges exactly the announced price.
    matches: (charged, minor) => Math.round(charged * 100) === minor,
  };
}

function foreignPricing({ rate, decimals, rounding }, { currency, language }) {
  const convert = (minor) => convertPrice(minor, rate, decimals, rounding);
  // Shoptet's own rounding may differ from ours by one minor unit of the page currency.
  const tolerance = 10 ** -decimals + 1e-9;
  return {
    converted: true,
    amount: convert,
    format: (minor) => formatAmount(convert(minor), decimals, currency, language),
    matches: (charged, minor) => Math.abs(charged - convert(minor)) <= tolerance,
  };
}

// Currency and language gate plus price handling for the store the page belongs to. `page` = {currency, language,
// decimals} (decimals: the store's price decimal places, or null). Returns null when the block must not be rendered:
// a language other than cs/sk, a page currency that is neither the base currency nor one with an exchange rate, or a
// store whose known price decimals differ from the backend `decimals` (the block would show another precision than
// Shoptet charges). Otherwise {converted, amount(minor), format(minor), matches(chargedMajor, minor)} for amounts in
// base-currency minor units (`amount` = the amount in major units of the page currency).
export function createPricing(config, page) {
  const { currency, language, decimals } = page;
  if (!currency || !SUPPORTED_LANGUAGES.includes(language)) return null;
  // An older backend names no base currency: CZK is expected in a Czech shop, EUR in a Slovak one.
  const base = config.baseCurrency || (language === "sk" ? "EUR" : "CZK");
  if (currency === base) return basePricing(currency, language);
  const entry = config.currencies ? config.currencies.get(currency) : undefined;
  if (!entry) return null;
  if (Number.isInteger(decimals) && decimals !== entry.decimals) return null;
  return foreignPricing(entry, page);
}

// What can be offered in the page currency. In another currency distinct base amounts may collapse: a tip that converts
// to 0 is dropped, and of tips that convert to the same amount only the first (smallest) is kept; a service or the card
// that converts to 0 is not offered. Returns null when nothing is left. The base currency is offered as it is.
// A coin image shows the face value in the base currency (the backend attaches its default coin images, Czech crowns,
// only to a shop whose base currency is CZK), so next to a converted amount the coin has no image (the images of the
// services and the card show no amount and stay).
export function offerFor(config, pricing) {
  if (!pricing.converted) return config;
  const seen = new Set();
  const tips = config.tips
    .filter((tip) => {
      const amount = pricing.amount(tip.amount);
      if (amount === 0 || seen.has(amount)) return false;
      seen.add(amount);
      return true;
    })
    .map((tip) => ({ amount: tip.amount, code: tip.code }));
  const priced = (item) => (item && pricing.amount(item.price) > 0 ? item : null);
  const offer = {
    ...config,
    tips,
    parcelProtection: priced(config.parcelProtection),
    priorityShipping: priced(config.priorityShipping),
    giftCard: priced(config.giftCard),
  };
  const empty = tips.length === 0 && !offer.parcelProtection && !offer.priorityShipping && !offer.giftCard;
  return empty ? null : offer;
}
