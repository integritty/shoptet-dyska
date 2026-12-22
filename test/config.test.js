import { afterEach, describe, expect, it, vi } from "vitest";

import { getPublicConfig } from "../src/footer/api.js";
import { loadConfig, normalizeConfig } from "../src/footer/config.js";
import { CONFIG, EUR_RATE, GUID, MULTI_CONFIG, installFetch } from "./helpers.js";

afterEach(() => {
  delete globalThis.fetch;
});

describe("normalizeConfig", () => {
  it("keeps only ready carriers and sorts the coins", () => {
    const raw = structuredClone(CONFIG);
    raw.carriers.tips.reverse();
    raw.carriers.priorityShipping = null;
    const config = normalizeConfig(raw);
    expect(config.tips.map((t) => t.amount)).toEqual([1000, 2000, 5000, 10000]);
    expect(config.parcelProtection).toEqual({ code: "DYSKA-PROTECTION", price: 2900 });
    expect(config.priorityShipping).toBeNull();
    expect(config.giftCard).toMatchObject({ code: "DYSKA-CARD", price: 4000, maxLength: 120, allowMultiple: true });
  });

  it("rejects inactive, unknown price unit and malformed payloads", () => {
    expect(normalizeConfig({ active: false })).toBeNull();
    expect(normalizeConfig({ ...CONFIG, priceUnit: "major" })).toBeNull();
    expect(normalizeConfig({ ...CONFIG, carriers: null })).toBeNull();
    expect(normalizeConfig(null)).toBeNull();
    expect(normalizeConfig("x")).toBeNull();
  });

  it("returns null when nothing would be shown (no carriers ready)", () => {
    const raw = { ...CONFIG, carriers: { tips: [], parcelProtection: null, priorityShipping: null, giftCard: null } };
    expect(normalizeConfig(raw)).toBeNull();
  });

  it("ignores a service that is disabled in settings or has a bad price", () => {
    const raw = structuredClone(CONFIG);
    raw.parcelProtection.enabled = false;
    raw.priorityShipping.price = -5;
    raw.giftCard.maxLength = 0;
    const config = normalizeConfig(raw);
    expect(config.parcelProtection).toBeNull();
    expect(config.priorityShipping).toBeNull();
    expect(config.giftCard).toBeNull();
  });

  it("drops coins with invalid amounts or codes", () => {
    const raw = structuredClone(CONFIG);
    raw.carriers.tips = [{ amount: 0, code: "X" }, { amount: 1000 }, { amount: 2000, code: "DYSKA-TIP-2000" }];
    expect(normalizeConfig(raw).tips).toEqual([{ amount: 2000, code: "DYSKA-TIP-2000" }]);
  });
});

// The code is used as a cart product code, so a poisoned backend answer must not reach addToCart.
describe("normalizeConfig: poisoned carrier codes", () => {
  const withCarriers = (carriers, extra) => normalizeConfig({ ...structuredClone(CONFIG), ...extra, carriers: { ...structuredClone(CONFIG.carriers), ...carriers } });

  it("drops a tip whose code is not exactly DYSKA-TIP-<amount>", () => {
    const config = withCarriers({
      tips: [
        { amount: 1000, code: "DYSKA-TIP-2000" }, // amount and code disagree
        { amount: 2000, code: "dyska-tip-2000" }, // lower case is not what the backend generates
        { amount: 3000, code: "DYSKA-TIP-3000 " },
        { amount: 4000, code: "DYSKA-TIP-04000" },
        { amount: 5000, code: "DYSKA-TIP-5000" },
        { amount: 12345678, code: "DYSKA-TIP-12345678" }, // more than 7 digits
        { amount: 6000, code: "DYSKA-PROTECTION" },
        { amount: 7000, code: "OTHER-PRODUCT" },
        { amount: 8000, code: "DYSKA-TIP-8000\nDYSKA-CARD" },
        { amount: 9000, code: "<img src=x>" },
        { amount: 1.5, code: "DYSKA-TIP-1.5" },
        { amount: "1000", code: "DYSKA-TIP-1000" },
      ],
    });
    expect(config.tips).toEqual([{ amount: 5000, code: "DYSKA-TIP-5000" }]);
  });

  it("requires the exact code of its own kind for services and the card", () => {
    const config = withCarriers({
      parcelProtection: { code: "DYSKA-PRIORITY" },
      priorityShipping: { code: "DYSKA-TIP-1000" },
      giftCard: { code: "DYSKA-PROTECTION" },
    });
    expect(config.parcelProtection).toBeNull();
    expect(config.priorityShipping).toBeNull();
    expect(config.giftCard).toBeNull();
    expect(config.tips).toHaveLength(4);
  });

  it("drops a code that is used twice (the first claim wins)", () => {
    const config = withCarriers({
      tips: [
        { amount: 1000, code: "DYSKA-TIP-1000" },
        { amount: 1000, code: "DYSKA-TIP-1000" },
        { amount: 2000, code: "DYSKA-TIP-2000" },
      ],
    });
    expect(config.tips.map((t) => t.code)).toEqual(["DYSKA-TIP-1000", "DYSKA-TIP-2000"]);
  });

  it("returns null when every code is poisoned, so the block is not shown at all", () => {
    expect(
      withCarriers({
        tips: [{ amount: 1000, code: "EVIL" }],
        parcelProtection: { code: "EVIL" },
        priorityShipping: { code: "EVIL" },
        giftCard: { code: "EVIL" },
      }),
    ).toBeNull();
  });

  it("ignores non-string codes and malformed carrier objects", () => {
    const config = withCarriers({ tips: [null, 5, { amount: 1000, code: 1000 }, { amount: 2000, code: "DYSKA-TIP-2000" }], parcelProtection: "x", priorityShipping: { code: null }, giftCard: [] });
    expect(config.tips).toHaveLength(1);
    expect(config.parcelProtection).toBeNull();
    expect(config.priorityShipping).toBeNull();
    expect(config.giftCard).toBeNull();
  });
});

describe("loadConfig", () => {
  it("requests the public config for the e-shop with a response.ok check and no credentials", async () => {
    const { requests } = installFetch();
    const config = await loadConfig("123456", undefined, { base: "https://api.example" });
    expect(config.tips).toHaveLength(4);
    expect(requests[0].url).toBe("https://api.example/api/v1/public/config?eshopId=123456");
    expect(requests[0].init.credentials).toBe("omit");
  });

  it("returns null for a non-2xx response", async () => {
    installFetch({ configStatus: 500 });
    await expect(loadConfig("123456")).resolves.toBeNull();
  });

  it("returns null when the backend says the add-on is inactive", async () => {
    installFetch({ config: { active: false } });
    await expect(loadConfig("123456")).resolves.toBeNull();
  });

  it("returns null (no exception) on a network error", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("network down");
    });
    await expect(loadConfig("123456")).resolves.toBeNull();
  });

  it("aborts and returns null after the timeout", async () => {
    globalThis.fetch = vi.fn(
      (url, init) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    await expect(loadConfig("123456", undefined, { timeoutMs: 20 })).resolves.toBeNull();
  });

  it("the timeout also covers reading the body", async () => {
    globalThis.fetch = vi.fn(async (url, init) => ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    }));
    await expect(loadConfig("123456", undefined, { timeoutMs: 20 })).resolves.toBeNull();
  });
});

describe("loadConfig: Multishop scope", () => {
  const BASE = { base: "https://api.example" };
  const urlOf = async (scope) => {
    const { requests } = installFetch();
    await loadConfig("123456", scope, BASE);
    return requests[0].url;
  };

  it("sends the sales channel GUID and the language of the store", async () => {
    expect(await urlOf({ channel: GUID, language: "cs" })).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}&lang=cs`);
    expect(await urlOf({ channel: GUID, language: "sk" })).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}&lang=sk`);
  });

  it("omits the channel when there is none and the language when it is not cs/sk", async () => {
    expect(await urlOf({ channel: null, language: "sk" })).toBe("https://api.example/api/v1/public/config?eshopId=123456&lang=sk");
    expect(await urlOf({ channel: GUID, language: "en" })).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}`);
    expect(await urlOf({ language: "CS" })).toBe("https://api.example/api/v1/public/config?eshopId=123456");
    expect(await urlOf(undefined)).toBe("https://api.example/api/v1/public/config?eshopId=123456");
  });

  it("URL-encodes the query values", async () => {
    const { requests } = installFetch();
    await getPublicConfig("1&x=2", { channel: "a b&lang=en", language: "cs" }, BASE);
    expect(requests[0].url).toBe("https://api.example/api/v1/public/config?eshopId=1%26x%3D2&channel=a+b%26lang%3Den&lang=cs");
  });
});

describe("normalizeConfig: currencies (Multishop)", () => {
  const withCurrencies = (currencies, extra) => normalizeConfig({ ...structuredClone(MULTI_CONFIG), currencies, ...extra });

  it("keeps the base currency and valid exchange entries", () => {
    const config = withCurrencies({ EUR: EUR_RATE, PLN: { rate: 5.8, decimals: 0, rounding: "up" }, HUF: { rate: 0.065, decimals: 4, rounding: "down" } });
    expect(config.baseCurrency).toBe("CZK");
    expect(Object.fromEntries(config.currencies)).toEqual({
      EUR: { rate: 24.5, decimals: 2, rounding: "math" },
      PLN: { rate: 5.8, decimals: 0, rounding: "up" },
      HUF: { rate: 0.065, decimals: 4, rounding: "down" },
    });
  });

  it("falls back to `currency` for the base currency and treats an unknown rounding as half-up", () => {
    const config = normalizeConfig({ ...structuredClone(MULTI_CONFIG), baseCurrency: undefined, currencies: { EUR: { ...EUR_RATE, rounding: "bankers" } } });
    expect(config.baseCurrency).toBe("CZK");
    expect(config.currencies.get("EUR").rounding).toBe("math");
    expect(withCurrencies({ EUR: { rate: 24.5, decimals: 2 } }).currencies.get("EUR").rounding).toBe("math");
  });

  it("drops poisoned entries", () => {
    const config = withCurrencies({
      EURO: EUR_RATE,
      "E R": EUR_RATE,
      CZK: EUR_RATE, // the base currency itself
      USD: { rate: 0, decimals: 2 },
      GBP: { rate: -1, decimals: 2 },
      CHF: { rate: "24.5", decimals: 2 },
      PLN: { rate: 1e9, decimals: 2 },
      HUF: { rate: 1e-9, decimals: 2 },
      RON: { rate: 5, decimals: 2.5 },
      BGN: { rate: 12, decimals: 5 },
      SEK: { rate: 2, decimals: -1 },
      NOK: { rate: 2, decimals: "2" },
      DKK: null,
      JPY: [1, 2],
      EUR: EUR_RATE,
    });
    expect([...config.currencies.keys()]).toEqual(["EUR"]);
    // Keys a JSON answer can carry that would be dangerous on a plain object.
    const proto = withCurrencies(JSON.parse('{"__proto__":{"rate":24.5,"decimals":2},"constructor":{"rate":1,"decimals":2}}'));
    expect(proto.currencies.size).toBe(0);
    expect(proto.currencies.get("constructor")).toBeUndefined();
  });

  it("upper-cases currency codes like the base currency, and drops a code that appears twice", () => {
    const lower = withCurrencies({ eur: EUR_RATE, pln: { rate: 5.8, decimals: 0, rounding: "up" } }, { baseCurrency: "czk" });
    expect(lower.baseCurrency).toBe("CZK");
    expect([...lower.currencies.keys()]).toEqual(["EUR", "PLN"]);
    expect(lower.currencies.get("EUR")).toEqual(EUR_RATE);
    // The base currency in another case is still the base currency.
    expect(withCurrencies({ czk: EUR_RATE, EUR: EUR_RATE }).currencies.has("CZK")).toBe(false);
    // "eur" and "EUR" with different data: ambiguous, neither is used.
    const twice = withCurrencies({ eur: { rate: 25, decimals: 2 }, EUR: EUR_RATE, PLN: { rate: 5.8, decimals: 0 } });
    expect([...twice.currencies.keys()]).toEqual(["PLN"]);
  });

  it("ignores a malformed currencies field and currencies without a valid base currency", () => {
    expect(withCurrencies([EUR_RATE]).currencies.size).toBe(0);
    expect(withCurrencies("EUR").currencies.size).toBe(0);
    const noBase = withCurrencies({ EUR: EUR_RATE }, { baseCurrency: "Kč", currency: undefined });
    expect(noBase.baseCurrency).toBeNull();
    expect(noBase.currencies.size).toBe(0);
  });

  it("an older config (no baseCurrency, no currencies) still works", () => {
    const config = normalizeConfig(structuredClone(CONFIG));
    expect(config.baseCurrency).toBeNull();
    expect(config.currencies.size).toBe(0);
    expect(config.tips).toHaveLength(4);
    expect(normalizeConfig({ ...structuredClone(CONFIG), currency: "eur" }).baseCurrency).toBe("EUR");
  });
});
