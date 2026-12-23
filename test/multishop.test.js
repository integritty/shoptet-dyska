import { afterEach, describe, expect, it, vi } from "vitest";

import { start } from "../src/footer/init.js";
import { detectPage, getCurrencyInfo, getSalesChannelGuid } from "../src/footer/shoptet.js";
import {
  CONFIG,
  EUR_CHARGED,
  GUID,
  MULTI_CONFIG,
  cartPage,
  installFetch,
  installShoptet,
  resetDom,
  setPath,
  uninstallShoptet,
} from "./helpers.js";

const NORM = { code: "NORM-1", quantity: 1 };
const EUR_STORE = { currency: "EUR", language: "sk", salesChannelId: 2, salesChannelGuid: GUID, chargedPrices: EUR_CHARGED };
let handle;
let shop;
let http;

const root = () => document.querySelector("[data-dyska-root]");
const plain = (node) => node.textContent.split(String.fromCharCode(160)).join(" ");
const alert = () => root().querySelector('[role="alert"]');

// One started add-on per test: a second start would be stopped by the <html data-dyska> marker of the first one, so a
// "no block" check after it would pass for the wrong reason. afterEach destroys the handle and resets the DOM.
function startOn(shopOptions, fetchOptions) {
  if (handle) throw new Error("startOn called twice in one test");
  setPath("/kosik/");
  cartPage();
  shop = installShoptet({ cart: [NORM], ...shopOptions });
  http = installFetch({ config: MULTI_CONFIG, ...fetchOptions });
  handle = start({ api: { base: "https://api.example" }, debounceMs: 20, cartOps: { timeoutMs: 400, pollMs: 5, refresh: vi.fn() } });
}

async function boot(shopOptions, fetchOptions) {
  startOn(shopOptions, fetchOptions);
  await vi.waitFor(() => expect(root()).not.toBeNull());
}

async function expectNoBlock(shopOptions, fetchOptions) {
  startOn(shopOptions, fetchOptions);
  await new Promise((r) => setTimeout(r, 30));
  expect(root()).toBeNull();
}

async function settle() {
  await handle.app.block.whenIdle();
  await vi.waitFor(() => expect(root().getAttribute("data-busy")).toBe("false"));
}

afterEach(() => {
  handle?.destroy();
  handle = null;
  resetDom();
  uninstallShoptet();
  delete globalThis.fetch;
  setPath("/");
});

describe("data layer: Multishop fields", () => {
  it("reads a valid sales channel GUID only", () => {
    installShoptet({ salesChannelGuid: GUID });
    expect(getSalesChannelGuid()).toBe(GUID);
    for (const value of [null, "", "not-a-guid", `${GUID}x`, `{${GUID}}`, 42]) {
      installShoptet({ salesChannelGuid: value });
      expect(getSalesChannelGuid()).toBeNull();
    }
    installShoptet();
    expect(getSalesChannelGuid()).toBeNull();
  });

  it("reads the price decimal places of the store currency", () => {
    installShoptet({ currencyInfo: { exchangeRate: 1, priceDecimalPlaces: 2, decimalSeparator: ",", symbol: "€", symbolLeft: 0 } });
    expect(getCurrencyInfo()).toEqual({ priceDecimalPlaces: 2 });
    installShoptet({ currencyInfo: { priceDecimalPlaces: "0" } });
    expect(getCurrencyInfo()).toEqual({ priceDecimalPlaces: 0 });
    for (const currencyInfo of [null, "x", { priceDecimalPlaces: 9 }, { priceDecimalPlaces: 1.5 }, { priceDecimalPlaces: null }]) {
      installShoptet({ currencyInfo });
      expect(getCurrencyInfo()).toEqual({ priceDecimalPlaces: null });
    }
  });

  it("recognises the cart of a Slovak store (pageType cart, also on /kosik/)", () => {
    expect(detectPage("/kosik/", "cart")).toBe("cart");
    expect(detectPage("/kosik/", undefined)).toBe("cart");
    expect(detectPage("/nakupny-kosik/", "cart")).toBe("cart");
    expect(detectPage("/nakupny-kosik/", "productDetail")).toBe("other");
  });
});

describe("Multishop store in the base currency", () => {
  it("asks for the config of its channel and language and shows the amounts as they are", async () => {
    await boot({ salesChannelGuid: GUID, salesChannelId: 1 });
    expect(http.requests[0].url).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}&lang=cs`);
    expect(plain(root().querySelector(".dyska-coin"))).toBe("10 Kč");
  });

  it("omits the channel when the domain is not assigned to one", async () => {
    await boot({ salesChannelGuid: null, salesChannelId: 1 });
    expect(http.requests[0].url).toBe("https://api.example/api/v1/public/config?eshopId=123456&lang=cs");
  });
});

describe("Multishop store in a foreign currency", () => {
  it("shows the converted prices (10 CZK -> 0,41 €) with the language of the store", async () => {
    await boot(EUR_STORE);
    expect(http.requests[0].url).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}&lang=sk`);
    expect([...root().querySelectorAll(".dyska-coin")].map(plain)).toEqual(["0,41 €", "0,82 €", "2,04 €", "4,08 €"]);
    expect(plain(root().querySelector('input[data-service="parcelProtection"]').closest("label"))).toContain("1,18 €");
    expect(root().querySelector(".dyska-tip .dyska-title").textContent).toBe("Pridať prepitné");
  });

  it("shows every measured price: services and the card too", async () => {
    await boot(EUR_STORE);
    expect(plain(root().querySelector('input[data-service="priorityShipping"]').closest("label"))).toContain("3,22 €");
    expect(plain(root().querySelector(".dyska-gift .dyska-title"))).toContain("(1,63 €)");
  });

  it("renders when the store's own price decimals equal the backend `decimals`", async () => {
    await boot({ ...EUR_STORE, currencyInfo: { priceDecimalPlaces: 2 } });
    expect(plain(root().querySelector(".dyska-coin"))).toBe("0,41 €");
  });

  it("accepts every price Shoptet charged on the live store", async () => {
    await boot(EUR_STORE);
    root().querySelector('.dyska-coin[data-code="DYSKA-TIP-10000"]').click();
    await settle();
    root().querySelector('input[data-service="parcelProtection"]').click();
    await settle();
    root().querySelector('input[data-service="priorityShipping"]').click();
    await settle();
    root().querySelector('.dyska-step[aria-label="Pridať kartičku"]').click();
    await settle();
    expect(shop.data.cart.map((l) => l.code)).toEqual(["NORM-1", "DYSKA-TIP-10000", "DYSKA-PROTECTION", "DYSKA-PRIORITY", "DYSKA-CARD"]);
    expect(alert().hidden).toBe(true);
  });

  it("accepts the price Shoptet charges in that currency", async () => {
    await boot(EUR_STORE);
    root().querySelector('.dyska-coin[data-code="DYSKA-TIP-1000"]').click();
    await settle();
    expect(shop.data.cart.find((l) => l.code === "DYSKA-TIP-1000").priceWithVat).toBe(0.41);
    expect(shop.calls).toEqual(["add:DYSKA-TIP-1000:1"]);
    expect(alert().hidden).toBe(true);
  });

  it("tolerates one minor unit of difference (Shoptet's own rounding)", async () => {
    await boot({ ...EUR_STORE, wrongPrices: { "DYSKA-TIP-1000": 0.42, "DYSKA-PROTECTION": 1.17 } });
    root().querySelector('.dyska-coin[data-code="DYSKA-TIP-1000"]').click();
    await settle();
    root().querySelector('input[data-service="parcelProtection"]').click();
    await settle();
    expect(shop.data.cart.map((l) => l.code)).toEqual(["NORM-1", "DYSKA-TIP-1000", "DYSKA-PROTECTION"]);
    expect(alert().hidden).toBe(true);
  });

  it("removes an item charged more than one minor unit off and shows the price error", async () => {
    await boot({ ...EUR_STORE, wrongPrices: { "DYSKA-TIP-1000": 0.43 } });
    root().querySelector('.dyska-coin[data-code="DYSKA-TIP-1000"]').click();
    await settle();
    expect(shop.calls).toEqual(["add:DYSKA-TIP-1000:1", "remove:DYSKA-TIP-1000"]);
    expect(alert().hidden).toBe(false);
    expect(alert().textContent).toBe("Cena doplnku v košíku nezodpovedá ponuke, preto bol z košíka odobraný.");
  });

  it("removes an item charged in base units (no conversion by Shoptet)", async () => {
    await boot({ ...EUR_STORE, wrongPrices: { "DYSKA-TIP-1000": 10 } });
    root().querySelector('.dyska-coin[data-code="DYSKA-TIP-1000"]').click();
    await settle();
    expect(shop.data.cart.map((l) => l.code)).toEqual(["NORM-1"]);
  });

  it("checks lines with a quantity above 1 too", async () => {
    await boot({ ...EUR_STORE, cart: [NORM, { code: "DYSKA-CARD", quantity: 1 }], wrongPrices: { "DYSKA-CARD": 99 } });
    root().querySelector('.dyska-step[aria-label="Pridať kartičku"]').click();
    await settle();
    expect(shop.data.cart.find((l) => l.code === "DYSKA-CARD")).toBeUndefined();
    expect(alert().hidden).toBe(false);
  });

  it("compares the converted price before discounts, so a coupon does not undo the change", async () => {
    await boot({ ...EUR_STORE, discountedPrices: { "DYSKA-PROTECTION": 1.06 } });
    root().querySelector('input[data-service="parcelProtection"]').click();
    await settle();
    expect(shop.data.cart.map((l) => l.code)).toEqual(["NORM-1", "DYSKA-PROTECTION"]);
    expect(alert().hidden).toBe(true);
  });
});

describe("Multishop: converted prices that collapse", () => {
  // 0.10 CZK -> 0 EUR; 10.10 CZK -> 0.41 EUR like 10 CZK; 0.20 CZK services -> 0.01 EUR, 0.10 CZK -> 0 EUR.
  const tip = (amount) => ({ amount, code: `DYSKA-TIP-${amount}` });
  const collapsing = (overrides) => ({
    ...MULTI_CONFIG,
    carriers: { ...MULTI_CONFIG.carriers, tips: [tip(10), tip(1000), tip(1010), tip(2000)] },
    ...overrides,
  });

  it("drops a tip that converts to 0 and keeps only the first of tips with the same converted amount", async () => {
    await boot(EUR_STORE, { config: collapsing() });
    const coins = [...root().querySelectorAll(".dyska-coin")];
    expect(coins.map(plain)).toEqual(["0,41 €", "0,82 €"]);
    expect(coins.map((coin) => coin.getAttribute("data-code"))).toEqual(["DYSKA-TIP-1000", "DYSKA-TIP-2000"]);
  });

  it("hides a service or the card that converts to 0", async () => {
    await boot(EUR_STORE, {
      config: collapsing({
        parcelProtection: { enabled: true, price: 10 },
        priorityShipping: { enabled: true, price: 20 },
        giftCard: { ...MULTI_CONFIG.giftCard, price: 0 },
      }),
    });
    expect(root().querySelector('input[data-service="parcelProtection"]')).toBeNull();
    expect(plain(root().querySelector('input[data-service="priorityShipping"]').closest("label"))).toContain("0,01 €");
    expect(root().querySelector(".dyska-gift")).toBeNull();
  });

  it("keeps the same amounts in the base currency (no conversion, nothing collapses)", async () => {
    await boot({ salesChannelGuid: GUID }, { config: collapsing({ giftCard: { ...MULTI_CONFIG.giftCard, price: 0 } }) });
    expect([...root().querySelectorAll(".dyska-coin")].map(plain)).toEqual(["0,10 Kč", "10 Kč", "10,10 Kč", "20 Kč"]);
    expect(root().querySelector(".dyska-gift")).not.toBeNull();
  });

  it("shows no block when nothing is left", async () => {
    const config = collapsing({ parcelProtection: { enabled: false }, priorityShipping: { enabled: false }, giftCard: { enabled: false } });
    await expectNoBlock(EUR_STORE, { config: { ...config, carriers: { ...config.carriers, tips: [tip(10)] } } });
  });
});

describe("Multishop: language from <html lang>", () => {
  it("no language in the data layer and no <html lang>: Czech", async () => {
    await boot({ salesChannelGuid: GUID, language: undefined });
    expect(http.requests[0].url).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}&lang=cs`);
    expect(root().querySelector(".dyska-tip .dyska-title").textContent).toBe("Přidat spropitné");
  });
});

describe("Multishop: stores that do not show the block", () => {
  it("a foreign currency the backend sends no exchange rate for", async () => {
    await expectNoBlock({ ...EUR_STORE, currency: "PLN" });
    expect(http.requests).toHaveLength(1);
  });

  it("a foreign currency when the backend sends no exchange rates at all", async () => {
    await expectNoBlock(EUR_STORE, { config: { ...MULTI_CONFIG, currencies: {} } });
    expect(http.requests).toHaveLength(1);
  });

  it("a store whose price decimals differ from the backend `decimals`", async () => {
    await expectNoBlock({ ...EUR_STORE, currencyInfo: { priceDecimalPlaces: 0 } });
    expect(http.requests).toHaveLength(1);
  });

  it("a store in another language sends no request at all", async () => {
    await expectNoBlock({ salesChannelGuid: GUID, language: "en" });
    expect(http.requests).toHaveLength(0);
  });

  it("a store in another language taken from <html lang> (no language in the data layer) sends no request", async () => {
    document.documentElement.setAttribute("lang", "en");
    await expectNoBlock({ salesChannelGuid: GUID, language: undefined });
    expect(http.requests).toHaveLength(0);
  });

  it("a store for which the backend answers inactive (block disabled for that store)", async () => {
    await expectNoBlock(EUR_STORE, { config: { active: false } });
    expect(http.requests[0].url).toContain(`channel=${GUID}`);
  });

  it("an older backend (no baseCurrency/currencies) in a foreign-currency store, as before", async () => {
    await expectNoBlock({ currency: "EUR", language: "cs" }, { config: CONFIG });
  });
});

describe("Multishop: older backend in a single store", () => {
  it("works exactly as before (CZK, exact price check)", async () => {
    await boot({ salesChannelGuid: GUID }, { config: CONFIG });
    expect(plain(root().querySelector(".dyska-coin"))).toBe("10 Kč");
    expect(http.requests[0].url).toBe(`https://api.example/api/v1/public/config?eshopId=123456&channel=${GUID}&lang=cs`);
  });
});
