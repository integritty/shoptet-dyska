import { ESHOP_ID_RE, GUID_RE, MAX_DECIMALS } from "./constants.js";

// Reads a key from the Shoptet data layer: getShoptetDataLayer() first, raw dataLayer as a fallback.
export function readDataLayer(key) {
  try {
    if (typeof getShoptetDataLayer === "function") {
      const value = getShoptetDataLayer(key);
      if (value !== undefined && value !== null) return value;
    }
  } catch {
    // fall through to the raw data layer
  }
  try {
    if (typeof dataLayer !== "undefined" && Array.isArray(dataLayer)) {
      for (const entry of dataLayer) {
        if (entry && entry.shoptet && entry.shoptet[key] !== undefined) return entry.shoptet[key];
      }
    }
  } catch {
    // data layer not readable
  }
  return undefined;
}

export function getEshopId() {
  const value = String(readDataLayer("projectId") ?? "");
  return ESHOP_ID_RE.test(value) ? value : null;
}

export function getCurrency() {
  const value = readDataLayer("currency");
  return typeof value === "string" && value ? value.toUpperCase() : null;
}

// Multishop: the GUID of the store (sales channel) the page belongs to. Null when the data layer has none (a domain that
// is not assigned to a channel, a shop without Multishop) or the value is not a GUID.
export function getSalesChannelGuid() {
  const value = readDataLayer("salesChannelGuid");
  return typeof value === "string" && GUID_RE.test(value) ? value : null;
}

// Currency settings of the current store. Only the number of price decimals is used: `exchangeRate` is relative to the
// store's own default currency, not to the project base currency, so it cannot convert the backend amounts.
export function getCurrencyInfo() {
  const info = readDataLayer("currencyInfo");
  if (!info || typeof info !== "object") return { priceDecimalPlaces: null };
  const raw = info.priceDecimalPlaces;
  const decimals = typeof raw === "string" && /^\d$/.test(raw) ? Number(raw) : raw;
  return { priceDecimalPlaces: Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS ? decimals : null };
}

// Language of the e-shop: the Shoptet data layer first, then <html lang>, otherwise Czech.
export function getLanguage() {
  const value = readDataLayer("language");
  if (typeof value === "string" && value) return value.toLowerCase().slice(0, 2);
  const lang = document.documentElement && document.documentElement.getAttribute("lang");
  return lang ? lang.toLowerCase().slice(0, 2) : "cs";
}

// Shoptet's own modal: `shoptet.modal.open(options)` passes the options to `$.colorbox` (the dialog the storefront
// opens its own images in). Null when the page has no such function (an unusual page or template); read on every use,
// so nothing is cached from before Shoptet set it up.
export function shoptetModal() {
  const shop = window.shoptet;
  const modal = shop && shop.modal;
  return modal && typeof modal.open === "function" ? modal : null;
}

// Returns "cart", "step1", "step2", "thankyou" or "other". The cart is recognised by its path or by pageType "cart"
// (a Slovak store of a Multishop project also uses /kosik/ with pageType "cart").
export function detectPage(pathname, pageType) {
  const path = String(pathname || "");
  if (/(?:^|\/)objednavka\/krok-2\/?$/.test(path)) return "step2";
  if (/(?:^|\/)objednavka\/krok-1\/?$/.test(path)) return "step1";
  if (/(?:^|\/)kosik\/?$/.test(path) || pageType === "cart") return "cart";
  if (pageType === "thankYou") return "thankyou";
  return "other";
}

// A price from a data layer cart line as a finite number, otherwise null.
function readPrice(value) {
  const price = value === undefined || value === null || value === "" ? NaN : Number(value);
  return Number.isFinite(price) ? price : null;
}

const positive = (price) => (price !== null && price > 0 ? price : null);

// Normalised cart lines from the data layer, or null when the cart is not available there.
export function readCartLines() {
  const cart = readDataLayer("cart");
  if (!Array.isArray(cart)) return null;
  const lines = [];
  for (const item of cart) {
    if (!item || typeof item.code !== "string") continue;
    const quantity = Number(item.quantity);
    lines.push({
      code: item.code.toUpperCase(),
      quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      itemId: item.itemId === undefined ? undefined : String(item.itemId),
      priceId: item.priceId === undefined ? undefined : String(item.priceId),
      // Unit price with VAT in major units (10.5 = 10.50) after discounts (a coupon or a discount rule lowers it), or
      // null when the data layer does not carry it.
      priceWithVat: readPrice(item.priceWithVat),
      // Unit price with VAT in major units before discounts (`priceWithoutDiscount`), or null when not carried. Without
      // a discount it equals priceWithVat (verified on a live shop); 0 or less is treated as missing, so a placeholder
      // can never pass or fail the price check in place of priceWithVat.
      listPrice: positive(readPrice(item.priceWithoutDiscount)),
    });
  }
  return lines;
}

export function quantityOf(lines, code) {
  const wanted = String(code).toUpperCase();
  return (lines || []).filter((line) => line.code === wanted).reduce((sum, line) => sum + line.quantity, 0);
}
