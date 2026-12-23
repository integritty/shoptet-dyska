import { describe, expect, it } from "vitest";

import { normalizeConfig } from "../src/footer/config.js";
import { convertPrice, createPricing, offerFor } from "../src/footer/currency.js";
import { formatAmount } from "../src/footer/format.js";
import { CONFIG, MULTI_CONFIG } from "./helpers.js";

const plain = (s) => s.split(String.fromCharCode(160)).join(" ");
const multi = normalizeConfig(structuredClone(MULTI_CONFIG));
const legacy = normalizeConfig(structuredClone(CONFIG));
const page = (currency, language, decimals = null) => ({ currency, language, decimals });

describe("convertPrice", () => {
  it("converts like Shoptet: 10 CZK at 24.5 CZK/EUR with 2 decimals is 0.41 EUR (measured on a live store)", () => {
    expect(convertPrice(1000, 24.5, 2, "math")).toBe(0.41);
  });

  it("matches all seven prices measured on the Shoptet SK test store (24.5 CZK/EUR, 2 decimals)", () => {
    const measured = [
      [1000, 0.41],
      [2000, 0.82],
      [5000, 2.04],
      [10000, 4.08],
      [2900, 1.18],
      [7900, 3.22],
      [4000, 1.63],
    ];
    for (const [minor, eur] of measured) expect(convertPrice(minor, 24.5, 2, "math")).toBe(eur);
  });

  it("rounds by the rounding mode: up = ceil, down = floor, math = half-up", () => {
    expect(convertPrice(1000, 24.5, 2, "up")).toBe(0.41);
    expect(convertPrice(1000, 24.5, 2, "down")).toBe(0.4);
    // 1 CZK at 8 = 0.125: the half goes up
    expect(convertPrice(100, 8, 2, "math")).toBe(0.13);
    expect(convertPrice(100, 8, 2, "down")).toBe(0.12);
    expect(convertPrice(100, 8, 2, "up")).toBe(0.13);
  });

  it("treats an unknown rounding mode as half-up", () => {
    expect(convertPrice(100, 8, 2, "bankers")).toBe(0.13);
    expect(convertPrice(100, 8, 2, undefined)).toBe(0.13);
  });

  it("supports other decimal places", () => {
    expect(convertPrice(5000, 24.5, 0, "math")).toBe(2);
    expect(convertPrice(5000, 24.5, 0, "up")).toBe(3);
    expect(convertPrice(1000, 24.5, 4, "math")).toBe(0.4082);
    // base EUR, rate in EUR per HUF: 1 EUR -> 400 HUF
    expect(convertPrice(100, 0.0025, 0, "math")).toBe(400);
  });

  it("does not move an exact result to the next unit through float noise", () => {
    expect(convertPrice(2450, 24.5, 2, "up")).toBe(1);
    expect(convertPrice(2450, 24.5, 2, "down")).toBe(1);
    expect(convertPrice(700, 0.07, 2, "up")).toBe(100);
    expect(convertPrice(30, 0.1, 2, "down")).toBe(3);
  });
});

describe("formatAmount", () => {
  it("shows the decimals of the currency, none for a whole amount", () => {
    expect(plain(formatAmount(0.41, 2, "EUR", "sk"))).toBe("0,41 €");
    expect(plain(formatAmount(1, 2, "EUR", "sk"))).toBe("1 €");
    expect(plain(formatAmount(0.4082, 4, "EUR", "cs"))).toBe("0,4082 €");
  });
});

describe("createPricing: currency and language gate", () => {
  it("renders the base currency as it is", () => {
    const pricing = createPricing(multi, page("CZK", "cs"));
    expect(plain(pricing.format(1000))).toBe("10 Kč");
    expect(plain(createPricing(multi, page("CZK", "sk")).format(1250))).toBe("12,50 CZK");
  });

  it("renders a foreign currency with an exchange rate, converted", () => {
    const pricing = createPricing(multi, page("EUR", "sk"));
    expect(plain(pricing.format(1000))).toBe("0,41 €");
    expect(plain(pricing.format(2450))).toBe("1 €");
    expect(plain(createPricing(multi, page("EUR", "cs")).format(2900))).toBe("1,18 €");
  });

  it("does not render a foreign currency without an exchange rate", () => {
    expect(createPricing(multi, page("PLN", "cs"))).toBeNull();
    expect(createPricing(multi, page(null, "cs"))).toBeNull();
  });

  it("does not render for a language other than cs/sk", () => {
    expect(createPricing(multi, page("CZK", "en"))).toBeNull();
    expect(createPricing(multi, page("EUR", "de"))).toBeNull();
    expect(createPricing(legacy, page("CZK", "pl"))).toBeNull();
  });

  it("older config without baseCurrency: CZK for Czech, EUR for Slovak shops, no conversion", () => {
    expect(plain(createPricing(legacy, page("CZK", "cs")).format(1000))).toBe("10 Kč");
    expect(plain(createPricing(legacy, page("EUR", "sk")).format(50))).toBe("0,50 €");
    expect(createPricing(legacy, page("EUR", "cs"))).toBeNull();
    expect(createPricing(legacy, page("CZK", "sk"))).toBeNull();
  });

  it("older config with `currency` only: that currency, no other", () => {
    const named = normalizeConfig({ ...structuredClone(CONFIG), currency: "EUR" });
    expect(createPricing(named, page("EUR", "cs"))).not.toBeNull();
    expect(createPricing(named, page("CZK", "cs"))).toBeNull();
  });
});

describe("createPricing: price check", () => {
  it("is exact in the base currency", () => {
    const { matches } = createPricing(multi, page("CZK", "cs"));
    expect(matches(10, 1000)).toBe(true);
    expect(matches(10.01, 1000)).toBe(false);
    expect(matches(9.99, 1000)).toBe(false);
  });

  it("allows one minor unit of the page currency in a foreign currency", () => {
    const { matches } = createPricing(multi, page("EUR", "sk"));
    expect(matches(0.41, 1000)).toBe(true);
    expect(matches(0.4, 1000)).toBe(true);
    expect(matches(0.42, 1000)).toBe(true);
    expect(matches(0.39, 1000)).toBe(false);
    expect(matches(0.43, 1000)).toBe(false);
    expect(matches(10, 1000)).toBe(false);
  });

  it("keeps the tolerance at one unit of `decimals` when the store's decimals are known and equal", () => {
    const { matches } = createPricing(multi, page("EUR", "sk", 2));
    expect(matches(0.42, 1000)).toBe(true);
    expect(matches(0.43, 1000)).toBe(false);
  });
});

describe("createPricing: store price decimals", () => {
  it("uses the backend `decimals` when the store's decimals are unknown", () => {
    expect(plain(createPricing(multi, page("EUR", "sk", null)).format(1000))).toBe("0,41 €");
  });

  it("uses the backend `decimals` when they equal the store's", () => {
    expect(plain(createPricing(multi, page("EUR", "sk", 2)).format(1000))).toBe("0,41 €");
  });

  it("does not render when the store's known decimals differ from the backend `decimals`", () => {
    expect(createPricing(multi, page("EUR", "sk", 0))).toBeNull();
    expect(createPricing(multi, page("EUR", "sk", 3))).toBeNull();
  });

  it("ignores the store's decimals in the base currency", () => {
    expect(plain(createPricing(multi, page("CZK", "cs", 0)).format(1050))).toBe("10,50 Kč");
  });
});

describe("offerFor: converted prices that collapse", () => {
  const tip = (amount) => ({ amount, code: `DYSKA-TIP-${amount}` });
  const config = (extra) => ({ ...multi, tips: [tip(10), tip(1000), tip(1010), tip(2000)], ...extra });
  const eur = createPricing(multi, page("EUR", "sk"));

  it("drops tips converted to 0 and keeps the first of tips with the same converted amount", () => {
    expect(offerFor(config(), eur).tips.map((t) => t.amount)).toEqual([1000, 2000]);
  });

  it("drops a service or the card converted to 0, keeps one converted to a non-zero amount", () => {
    const offer = offerFor(
      config({ parcelProtection: { code: "DYSKA-PROTECTION", price: 10 }, priorityShipping: { code: "DYSKA-PRIORITY", price: 20 }, giftCard: { ...multi.giftCard, price: 0 } }),
      eur,
    );
    expect(offer.parcelProtection).toBeNull();
    expect(offer.priorityShipping).toEqual({ code: "DYSKA-PRIORITY", price: 20 });
    expect(offer.giftCard).toBeNull();
  });

  it("returns null when nothing is left", () => {
    expect(offerFor(config({ tips: [tip(10)], parcelProtection: null, priorityShipping: null, giftCard: null }), eur)).toBeNull();
  });

  it("changes nothing in the base currency", () => {
    const base = config({ giftCard: { ...multi.giftCard, price: 0 } });
    expect(offerFor(base, createPricing(multi, page("CZK", "cs")))).toBe(base);
  });
});
