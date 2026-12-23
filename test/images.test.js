import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeConfig } from "../src/footer/config.js";
import { createPricing, offerFor } from "../src/footer/currency.js";
import { textsFor } from "../src/footer/i18n.js";
import { MAX_COVER_ZOOM, cdnImageUrl, contentRect, coverZoom, cropRect, readImage } from "../src/footer/image.js";
import { start } from "../src/footer/init.js";
import { createLightbox } from "../src/footer/lightbox.js";
import { createView } from "../src/footer/view.js";
import { renderScenarios } from "./fixtures/view-scenarios.js";
import { CONFIG, EUR_CHARGED, GUID, MULTI_CONFIG, cartPage, installFetch, installShoptet, resetDom, setPath, uninstallShoptet } from "./helpers.js";

// The shop file area of the Shoptet CDN, as the storefront serves product images (/usr/<shop host>/user/shop/<size>/).
const SHOP = "https://cdn.myshoptet.com/usr/dyska.example/user/shop";
const CDN = `${SHOP}/orig`;
const image = (name, extra) => ({ thumb: `${CDN}/${name}-thumb.webp`, full: `${CDN}/${name}.webp`, ...extra });

// CONFIG with an image on every carrier (the coins show 10/20/50/100 CZK coins, the card and services their pictures).
function withImages(config) {
  const raw = structuredClone(config);
  raw.carriers.tips = raw.carriers.tips.map((tip) => ({ ...tip, image: image(`coin-${tip.amount}`) }));
  raw.carriers.parcelProtection.image = image("protection");
  raw.carriers.priorityShipping.image = image("priority");
  raw.carriers.giftCard.image = image("card", { width: 800, height: 600 });
  return raw;
}

const STATE = {
  visible: true,
  busy: false,
  error: false,
  tipCode: null,
  services: { parcelProtection: false, priorityShipping: false },
  cardCount: 0,
  texts: [],
  orphans: 0,
};

const views = [];

function build(raw, language = "cs", rawConfig = false) {
  const config = rawConfig ? raw : normalizeConfig(raw);
  const handlers = { onTip: vi.fn(), onService: vi.fn(), onCards: vi.fn(), onNote: vi.fn(), onRemoveOrphans: vi.fn() };
  const view = createView({ config, text: textsFor(language, config.texts), fmt: (m) => `${m / 100} Kč`, handlers });
  document.body.appendChild(view.root);
  view.update(STATE);
  view.spies = handlers;
  views.push(view);
  return view;
}

const lightboxes = () => document.querySelectorAll(".dyska-lightbox");
const lightbox = () => document.querySelector(".dyska-lightbox");
const isOpen = () => Boolean(lightbox()) && lightbox().hasAttribute("open");
const key = (name, options) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
  document.activeElement.dispatchEvent(event);
  return event;
};

const root = document.documentElement;

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.textContent = "";
  document.body.removeAttribute("style");
  root.removeAttribute("style");
  delete root.clientWidth;
});

describe("cdnImageUrl / readImage: only the shop file area of the Shoptet CDN", () => {
  const PATH = "/usr/dyska.example/user/shop/big/a.png";

  it("accepts https URLs in /usr/<shop host>/user/shop/<size>/<file> on the two CDN hosts and normalises them", () => {
    expect(cdnImageUrl(`${CDN}/a.png`)).toBe(`${CDN}/a.png`);
    const api = "https://cdn-api.myshoptet.com/usr/integritty.myshoptet.com/user/shop/detail/12_card-1.webp?v=2";
    expect(cdnImageUrl(api)).toBe(api);
    expect(cdnImageUrl("https://cdn.myshoptet.com/usr/www.obchod.cz/user/shop/related/a_b~c+(1).JPG")).not.toBeNull();
    expect(cdnImageUrl("HTTPS://CDN.MYSHOPTET.COM/usr/Shop.Example.cz/user/shop/big/A.png")).toBe(
      "https://cdn.myshoptet.com/usr/Shop.Example.cz/user/shop/big/A.png",
    );
    // the default port is dropped by the URL parser, so ":443" is accepted and does not appear in the result
    expect(cdnImageUrl(`https://cdn.myshoptet.com:443${PATH}`)).toBe(`https://cdn.myshoptet.com${PATH}`);
    // non-ASCII file names come out percent-encoded
    expect(cdnImageUrl("https://cdn.myshoptet.com/usr/a.cz/user/shop/big/karti\u010dka.png")).toBe(
      "https://cdn.myshoptet.com/usr/a.cz/user/shop/big/karti%C4%8Dka.png",
    );
  });

  it("refuses other hosts, including the storefront and any other *.myshoptet.com host", () => {
    const hosts = [
      "https://328431.myshoptet.com/user/a.png",
      `https://integritty.myshoptet.com${PATH}`,
      `https://dyska.myshoptet.com${PATH}`,
      "https://.myshoptet.com/a",
      `https://.myshoptet.com${PATH}`,
      `https://myshoptet.com${PATH}`,
      `https://cdn.myshoptet.com.evil.example${PATH}`,
      `https://cdn.myshoptet.com.${PATH}`,
      `https://cdn2.myshoptet.com${PATH}`,
      `https://evilmyshoptet.com${PATH}`,
    ];
    for (const value of hosts) expect(cdnImageUrl(value), value).toBeNull();
  });

  it("refuses other paths on the CDN hosts", () => {
    const paths = [
      "/a.png",
      "/prj/dist/master/cms/templates/img/a.png",
      "/addons/dyska/a.png",
      "/usr/dyska.example/user/documents/a.pdf",
      "/usr/dyska.example/user/shop/a.png",
      "/usr/dyska.example/user/shop/big/sub/a.png",
      "/usr/dyska.example/user/shop//a.png",
      "/usr/dyska.example/user/shop/big/",
      "/usr//user/shop/big/a.png",
      "/usr/localhost/user/shop/big/a.png",
      "/usr/-bad.example/user/shop/big/a.png",
      "/usr/dyska.example/user/shop/big/.htaccess",
      "/usr/dyska.example/user/shop/big/a..png",
      "/usr/dyska.example/user/shop/big/a%2Fb.png",
      "/usr/dyska.example/user/shop/big/a%2fb.png",
      "/usr/dyska.example/user/shop/big/a%5Cb.png",
      "/usr/dyska.example/user/shop/big/a%2e%2e.png",
      "/usr/dyska.example/user/shop/big/a%00.png",
      "/usr/dyska.example/user/shop/big/..%2f..%2fa.png",
      // dot segments are resolved by the parser and the result no longer matches
      "/usr/dyska.example/user/shop/big/../../../prj/a.png",
      "/usr/dyska.example/user/shop/big/%2e%2e/%2e%2e/x/a.png",
    ];
    for (const path of paths) {
      expect(cdnImageUrl(`https://cdn.myshoptet.com${path}`), path).toBeNull();
      expect(cdnImageUrl(`https://cdn-api.myshoptet.com${path}`), path).toBeNull();
    }
  });

  it("refuses poisoned URLs", () => {
    const poisoned = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)//cdn.myshoptet.com",
      `http://cdn.myshoptet.com${PATH}`,
      `https://evil.example${PATH}`,
      "https://evil.example/#.myshoptet.com",
      "https://evil.example/?x=.myshoptet.com",
      "data:image/png;base64,iVBORw0KGgo=",
      `blob:https://cdn.myshoptet.com${PATH}`,
      // relative, protocol-relative and scheme-relative forms (the last three the URL parser would complete)
      `//cdn.myshoptet.com${PATH}`,
      PATH,
      "a.png",
      `https:cdn.myshoptet.com${PATH}`,
      `https:/cdn.myshoptet.com${PATH}`,
      `https:\\\\cdn.myshoptet.com${PATH}`,
      `https://user:pass@cdn.myshoptet.com${PATH}`,
      `https://user@cdn.myshoptet.com${PATH}`,
      `https://evil.example@cdn.myshoptet.com${PATH}`,
      `https://cdn.myshoptet.com:8443${PATH}`,
      `https://cdn.myshoptet.com:80${PATH}`,
      ` https://cdn.myshoptet.com${PATH}`,
      `https://cdn.mysho\nptet.com${PATH}`,
      "https://cdn.myshoptet.com/usr/dyska.example/user/shop/big/a b.png",
      // format characters (Cf), as in the text sanitiser: zero-width space, bidi override, BOM
      "https://cdn.myshoptet.com/usr/dyska.example/user/shop/big/a\u200b.png",
      "https://cdn.myshoptet.com/usr/dyska.example/user/shop/big/\u202egnp.a",
      "\ufeffhttps://cdn.myshoptet.com/usr/dyska.example/user/shop/big/a.png",
      `https://cdn.myshoptet.com/usr/dyska.example/user/shop/big/${"a".repeat(2048)}.png`,
      "",
      null,
      undefined,
      42,
      { href: `${CDN}/a.png` },
    ];
    for (const value of poisoned) expect(cdnImageUrl(value), String(value)).toBeNull();
  });

  it("needs both URLs; width and height are optional integers 1-4000, anything else drops the image", () => {
    expect(readImage(image("a"))).toEqual(image("a"));
    expect(readImage(image("a", { width: 1, height: 4000 }))).toEqual(image("a", { width: 1, height: 4000 }));
    expect(readImage(image("a", { width: null }))).toEqual(image("a"));
    expect(readImage({ thumb: `${CDN}/a.png` })).toBeNull();
    expect(readImage({ full: `${CDN}/a.png` })).toBeNull();
    expect(readImage({ thumb: `${CDN}/a.png`, full: "https://evil.example/a.png" })).toBeNull();
    expect(readImage({ thumb: "javascript:alert(1)", full: `${CDN}/a.png` })).toBeNull();
    for (const size of [0, -1, 1.5, 4001, "92", Number.NaN, Infinity, true]) {
      expect(readImage(image("a", { width: size })), String(size)).toBeNull();
      expect(readImage(image("a", { height: size })), String(size)).toBeNull();
    }
    for (const raw of [null, "x", [], [image("a")], 5]) expect(readImage(raw)).toBeNull();
  });

  it("keeps only the known fields", () => {
    expect(readImage({ ...image("a"), onerror: "alert(1)", srcset: "https://evil.example/a.png 2x" })).toEqual(image("a"));
  });
});

describe("normalizeConfig: item images", () => {
  it("adds a valid image to every kind of item", () => {
    const config = normalizeConfig(withImages(CONFIG));
    expect(config.tips[0]).toEqual({ amount: 1000, code: "DYSKA-TIP-1000", image: image("coin-1000") });
    expect(config.parcelProtection).toEqual({ code: "DYSKA-PROTECTION", price: 2900, image: image("protection") });
    expect(config.priorityShipping.image).toEqual(image("priority"));
    expect(config.giftCard.image).toEqual(image("card", { width: 800, height: 600 }));
  });

  it("drops a poisoned image but keeps the item", () => {
    const raw = withImages(CONFIG);
    raw.carriers.tips[0].image = { thumb: "javascript:alert(1)", full: "javascript:alert(1)" };
    raw.carriers.tips[1].image = image("x", { width: 9000 });
    raw.carriers.tips[2].image = "https://cdn.myshoptet.com/a.png";
    raw.carriers.parcelProtection.image = { thumb: "http://cdn.myshoptet.com/a.png", full: `${CDN}/a.png` };
    raw.carriers.priorityShipping.image = { thumb: "data:image/png;base64,AAAA", full: `${CDN}/a.png` };
    raw.carriers.giftCard.image = { thumb: `${CDN}/a.png`, full: "//evil.example/a.png" };
    const config = normalizeConfig(raw);
    expect(config.tips.map((tip) => tip.image)).toEqual([undefined, undefined, undefined, image("coin-10000")]);
    expect(config.tips).toHaveLength(4);
    expect(config.parcelProtection).toEqual({ code: "DYSKA-PROTECTION", price: 2900 });
    expect(config.priorityShipping).toEqual({ code: "DYSKA-PRIORITY", price: 7900 });
    expect(config.giftCard).toEqual({ code: "DYSKA-CARD", price: 4000, maxLength: 120, allowMultiple: true });
  });

  it("an image never rescues an item with a bad code", () => {
    const raw = withImages(CONFIG);
    raw.carriers.giftCard.code = "EVIL";
    expect(normalizeConfig(raw).giftCard).toBeNull();
  });

  it("without images the items keep exactly their old shape", () => {
    const config = normalizeConfig(CONFIG);
    for (const item of [...config.tips, config.parcelProtection, config.priorityShipping, config.giftCard]) {
      expect(Object.keys(item)).not.toContain("image");
    }
  });
});

describe("offerFor: coin images only in the base currency", () => {
  const multi = () => normalizeConfig(withImages(MULTI_CONFIG));
  const page = (currency, language) => ({ currency, language, decimals: null });

  it("keeps the coin images in the base currency", () => {
    const config = multi();
    expect(offerFor(config, createPricing(config, page("CZK", "cs"))).tips.every((tip) => tip.image)).toBe(true);
  });

  it("drops the coin images next to converted amounts, but keeps the card and service images", () => {
    const config = multi();
    const offer = offerFor(config, createPricing(config, page("EUR", "sk")));
    expect(offer.tips.length).toBeGreaterThan(0);
    expect(offer.tips.some((tip) => "image" in tip)).toBe(false);
    expect(offer.giftCard.image).toEqual(image("card", { width: 800, height: 600 }));
    expect(offer.parcelProtection.image).toEqual(image("protection"));
    // the config itself is not changed
    expect(config.tips.every((tip) => tip.image)).toBe(true);
  });
});

describe("view: coin images", () => {
  it("renders a decorative, lazy, fixed-size image inside the coin; the button keeps the price as its text", () => {
    const view = build(withImages(CONFIG));
    const coins = [...view.root.querySelectorAll(".dyska-coin")];
    expect(coins.map((coin) => coin.textContent)).toEqual(["10 Kč", "20 Kč", "50 Kč", "100 Kč"]);
    const img = coins[0].querySelector("img");
    expect(img.getAttribute("src")).toBe(`${CDN}/coin-1000-thumb.webp`);
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("decoding")).toBe("async");
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect([img.getAttribute("width"), img.getAttribute("height")]).toEqual(["58", "58"]);
    expect(coins[0].classList.contains("dyska-coin--image")).toBe(true);
    expect(coins[0].querySelector(".dyska-coin-label").textContent).toBe("10 Kč");
  });

  it("sets src last, after loading and referrerpolicy (an image starts loading once src is set)", () => {
    const img = build(withImages(CONFIG)).root.querySelector(".dyska-coin img");
    const names = img.getAttributeNames();
    expect(names[names.length - 1]).toBe("src");
    expect(names.indexOf("loading")).toBeLessThan(names.indexOf("src"));
    expect(names.indexOf("referrerpolicy")).toBeLessThan(names.indexOf("src"));
  });

  it("pressed state and clicks work as without images", () => {
    const view = build(withImages(CONFIG));
    view.update({ ...STATE, tipCode: "DYSKA-TIP-2000" });
    const coins = [...view.root.querySelectorAll(".dyska-coin")];
    expect(coins.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"]);
    coins[2].querySelector("img").click();
    expect(view.spies.onTip).toHaveBeenCalledWith("DYSKA-TIP-5000");
  });

  it("a coin without an image stays a plain text coin next to coins with images", () => {
    const raw = withImages(CONFIG);
    delete raw.carriers.tips[1].image;
    const coins = build(raw).root.querySelectorAll(".dyska-coin");
    expect(coins[1].children).toHaveLength(0);
    expect(coins[1].className).toBe("dyska-coin");
    expect(coins[0].querySelector("img")).not.toBeNull();
  });

  it("never loads an image that did not pass the CDN check, even if a config skipped normalizeConfig", () => {
    const config = normalizeConfig(withImages(CONFIG));
    config.tips[0] = { ...config.tips[0], image: { thumb: "https://evil.example/a.png", full: "https://evil.example/a.png" } };
    config.giftCard = { ...config.giftCard, image: { thumb: "javascript:alert(1)", full: `${CDN}/a.png` } };
    config.parcelProtection = { ...config.parcelProtection, image: { thumb: "//evil.example/a.png", full: `${CDN}/a.png` } };
    const view = build(config, "cs", true);
    for (const img of view.root.querySelectorAll("img")) expect(img.getAttribute("src").startsWith("https://cdn.myshoptet.com/")).toBe(true);
    expect(view.root.querySelector(".dyska-coin").querySelector("img")).toBeNull();
    expect(view.root.querySelector(".dyska-thumb")).toBeNull();
    expect(view.root.querySelector('input[data-service="parcelProtection"]').parentNode.querySelector("img")).toBeNull();
  });
});

describe("view: service images", () => {
  it("shows a small decorative image before the name", () => {
    const view = build(withImages(CONFIG));
    const row = view.root.querySelector('input[data-service="parcelProtection"]').closest("label");
    expect(row.classList.contains("dyska-service--image")).toBe(true);
    const img = row.querySelector("img");
    // wrapped in a span that clips the zoomed image (data-crop) without clipping the row and its checkbox
    expect(img.parentNode.className).toBe("dyska-service-media");
    expect(img.parentNode.parentNode).toBe(row);
    expect(img.parentNode.nextElementSibling.className).toBe("dyska-service-name");
    expect(img.getAttribute("src")).toBe(`${CDN}/protection-thumb.webp`);
    expect(img.getAttribute("alt")).toBe("");
    expect([img.getAttribute("width"), img.getAttribute("height"), img.getAttribute("loading")]).toEqual(["40", "40", "lazy"]);
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
  });
});

describe("view: gift card thumbnail and lightbox", () => {
  const thumb = (view) => view.root.querySelector(".dyska-thumb");
  const closeButton = () => lightbox().querySelector(".dyska-lightbox-close");

  // jsdom has no layout (offsetParent is always null): here an element is rendered when it is connected and not inside
  // a [hidden] element, which is what the block's own stylesheet does.
  let offsetParent;
  beforeEach(() => {
    offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      configurable: true,
      get() {
        return this.isConnected && !this.closest("[hidden]") ? document.body : null;
      },
    });
  });
  afterEach(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", offsetParent);
  });

  it("shows a 92x92 thumbnail button with a magnifier next to the title and hint", () => {
    const view = build(withImages(CONFIG));
    const button = thumb(view);
    expect(button.type).toBe("button");
    expect(button.getAttribute("aria-label")).toBe("Zvětšit náhled kartičky");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    const img = button.querySelector("img");
    expect([img.getAttribute("alt"), img.getAttribute("width"), img.getAttribute("height")]).toEqual(["", "92", "92"]);
    expect(img.getAttribute("src")).toBe(`${CDN}/card-thumb.webp`);
    const icon = button.querySelector("svg");
    expect(icon.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.getAttribute("focusable")).toBe("false");
    // fill and stroke come from the stylesheet (see styles.test.js), not from attributes a template rule would beat
    expect(["fill", "stroke"].filter((name) => icon.hasAttribute(name))).toEqual([]);
    const text = view.root.querySelector(".dyska-gift-head .dyska-gift-text");
    expect([...text.children].map((n) => n.className)).toEqual(["dyska-title", "dyska-hint"]);
    expect(view.root.querySelector(".dyska-gift").getAttribute("aria-labelledby")).toBe("dyska-gift-title");
    expect(document.getElementById("dyska-gift-title")).not.toBeNull();
  });

  it("uses Slovak labels in a Slovak store", () => {
    const view = build(withImages(CONFIG), "sk");
    expect(thumb(view).getAttribute("aria-label")).toBe("Zväčšiť náhľad kartičky");
    thumb(view).click();
    expect(closeButton().getAttribute("aria-label")).toBe("Zavrieť");
    expect(lightbox().getAttribute("aria-label")).toBe("Darčeková kartička");
  });

  it("the control labels cannot be overridden by merchant texts", () => {
    const raw = { ...withImages(CONFIG), texts: { cardZoom: "<b>x</b>", close: "Pryč" } };
    expect(normalizeConfig(raw).texts).toEqual({});
    const view = build(raw);
    expect(thumb(view).getAttribute("aria-label")).toBe("Zvětšit náhled kartičky");
  });

  it("creates no lightbox before the first open", () => {
    build(withImages(CONFIG));
    expect(lightboxes()).toHaveLength(0);
  });

  it("opens a modal dialog with the full image, moves focus to the close button and locks the page scroll", () => {
    root.style.setProperty("overflow", "auto");
    const view = build(withImages(CONFIG));
    thumb(view).click();
    const box = lightbox();
    expect(isOpen()).toBe(true);
    expect(box.parentNode).toBe(document.body);
    expect(box.getAttribute("role")).toBe("dialog");
    expect(box.getAttribute("aria-modal")).toBe("true");
    // named once: by the dialog; the image is its only content and does not repeat the name
    expect(box.getAttribute("aria-label")).toBe("Dárková kartička");
    const img = box.querySelector("img");
    expect(img.getAttribute("src")).toBe(`${CDN}/card.webp`);
    expect(img.getAttribute("alt")).toBe("");
    expect([img.getAttribute("width"), img.getAttribute("height")]).toEqual(["800", "600"]);
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
    const close = closeButton();
    expect(close.getAttribute("aria-label")).toBe("Zavřít");
    expect(close.type).toBe("button");
    expect(close.textContent).toBe("");
    const icon = close.querySelector("svg");
    expect([icon.namespaceURI, icon.getAttribute("aria-hidden"), icon.getAttribute("focusable")]).toEqual(["http://www.w3.org/2000/svg", "true", "false"]);
    expect(document.activeElement).toBe(close);
    expect(root.style.getPropertyValue("overflow")).toBe("hidden");
    expect(document.body.style.getPropertyValue("overflow")).toBe("");
    close.click();
    expect(isOpen()).toBe(false);
    expect(root.style.getPropertyValue("overflow")).toBe("auto");
    expect(document.activeElement).toBe(thumb(view));
  });

  it("closes on Esc and returns focus to the thumbnail (the block gets no tabindex)", () => {
    const view = build(withImages(CONFIG));
    thumb(view).click();
    const event = key("Escape");
    expect(event.defaultPrevented).toBe(true);
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(thumb(view));
    expect(view.root.hasAttribute("tabindex")).toBe(false);
    expect(root.style.getPropertyValue("overflow")).toBe("");
  });

  it("closes on a click outside the image, but not on the image itself", () => {
    const view = build(withImages(CONFIG));
    thumb(view).click();
    lightbox().querySelector("img").click();
    expect(isOpen()).toBe(true);
    lightbox().click();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(thumb(view));
  });

  it("a press that starts on the image and ends on the backdrop (a drag) does not close", () => {
    const view = build(withImages(CONFIG));
    thumb(view).click();
    const down = (target) => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    down(lightbox().querySelector("img"));
    // the browser sends the click of such a drag to the common ancestor, the dialog
    lightbox().click();
    expect(isOpen()).toBe(true);
    // a later click is judged on its own press again
    down(lightbox());
    lightbox().click();
    expect(isOpen()).toBe(false);
    // a keyboard click on the close button after a drag (no pointerdown) still closes
    thumb(view).click();
    down(lightbox().querySelector("img"));
    lightbox().click();
    closeButton().click();
    expect(isOpen()).toBe(false);
  });

  it("traps the focus inside while open (Tab, Shift+Tab, focus moved outside)", () => {
    const view = build(withImages(CONFIG));
    thumb(view).click();
    const close = closeButton();
    expect(document.activeElement).toBe(close);
    // jsdom never moves the focus on a synthetic Tab, so assert what the handler does: it cancels the key and focuses
    // the close button itself.
    const focus = vi.spyOn(close, "focus");
    expect(key("Tab").defaultPrevented).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(key("Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(focus).toHaveBeenCalledTimes(2);
    // a real focus change to the page behind (focusin) is sent back
    view.root.querySelector(".dyska-coin").focus();
    expect(focus).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(close);
    // after closing, nothing is trapped any more
    close.click();
    focus.mockClear();
    const coin = view.root.querySelector(".dyska-coin");
    coin.focus();
    expect(document.activeElement).toBe(coin);
    expect(key("Tab").defaultPrevented).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });

  it("on close, focus goes to the block when the thumbnail is no longer in the document", () => {
    const view = build(withImages(CONFIG));
    const button = thumb(view);
    button.click();
    button.remove();
    key("Escape");
    expect(document.activeElement).toBe(view.root);
    expect(view.root.getAttribute("tabindex")).toBe("-1");
    // tabindex is there only for that focus
    view.root.blur();
    expect(view.root.hasAttribute("tabindex")).toBe(false);
  });

  it("on close, focus goes to the block heading when the thumbnail is not rendered", () => {
    const view = build({ ...withImages(CONFIG), texts: { blockTitle: "Něco navíc" } });
    thumb(view).click();
    thumb(view).hidden = true;
    closeButton().click();
    const heading = view.root.querySelector(".dyska-block-title");
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(view.root.hasAttribute("tabindex")).toBe(false);
  });

  it("reuses one lightbox element for every open", () => {
    const view = build(withImages(CONFIG));
    for (let i = 0; i < 3; i += 1) {
      thumb(view).click();
      key("Escape");
    }
    expect(lightboxes()).toHaveLength(1);
    thumb(view).click();
    thumb(view).click();
    expect(lightboxes()).toHaveLength(1);
  });

  it("locks the scroll on <html> and compensates the scrollbar width with padding-right", () => {
    Object.defineProperty(root, "clientWidth", { configurable: true, value: window.innerWidth - 15 });
    root.style.setProperty("padding-right", "10px");
    const view = build(withImages(CONFIG));
    thumb(view).click();
    expect(root.style.getPropertyValue("overflow")).toBe("hidden");
    expect(root.style.getPropertyValue("padding-right")).toBe("25px");
    key("Escape");
    expect(root.style.getPropertyValue("overflow")).toBe("");
    expect(root.style.getPropertyValue("padding-right")).toBe("10px");
  });

  it("adds no padding when the page has no scrollbar, and leaves an empty style when there was none", () => {
    Object.defineProperty(root, "clientWidth", { configurable: true, value: window.innerWidth });
    const view = build(withImages(CONFIG));
    thumb(view).click();
    expect(root.style.getPropertyValue("overflow")).toBe("hidden");
    expect(root.style.getPropertyValue("padding-right")).toBe("");
    key("Escape");
    expect(root.style.length).toBe(0);
  });

  it("restores the page's own inline value with its priority", () => {
    root.style.setProperty("overflow", "auto", "important");
    const view = build(withImages(CONFIG));
    thumb(view).click();
    expect([root.style.getPropertyValue("overflow"), root.style.getPropertyPriority("overflow")]).toEqual(["hidden", ""]);
    key("Escape");
    expect([root.style.getPropertyValue("overflow"), root.style.getPropertyPriority("overflow")]).toEqual(["auto", "important"]);
  });

  it("keeps a change the template made while the lightbox was open", () => {
    Object.defineProperty(root, "clientWidth", { configurable: true, value: window.innerWidth - 15 });
    const view = build(withImages(CONFIG));
    thumb(view).click();
    root.style.setProperty("overflow", "scroll");
    root.style.setProperty("padding-right", "15px", "important");
    key("Escape");
    expect(root.style.getPropertyValue("overflow")).toBe("scroll");
    expect([root.style.getPropertyValue("padding-right"), root.style.getPropertyPriority("padding-right")]).toEqual(["15px", "important"]);
  });

  it("destroy removes the block and the lightbox, unlocks the scroll and stops the focus trap", () => {
    const view = build(withImages(CONFIG));
    thumb(view).click();
    view.destroy();
    views.splice(views.indexOf(view), 1);
    expect(lightboxes()).toHaveLength(0);
    expect(view.root.isConnected).toBe(false);
    expect(view.root.hasAttribute("tabindex")).toBe(false);
    expect(root.style.getPropertyValue("overflow")).toBe("");
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
  });

  it("closes the lightbox when the block gets hidden", () => {
    const view = build(withImages(CONFIG));
    thumb(view).click();
    view.update({ ...STATE, unavailable: true });
    expect(isOpen()).toBe(false);
    expect(root.style.getPropertyValue("overflow")).toBe("");
    // nothing of the block is rendered, so nothing gets a tabindex
    expect(view.root.hasAttribute("tabindex")).toBe(false);
  });

  // Like browsers: close() removes `open` at once and fires `close` later, from a queued task.
  function mockNativeDialog() {
    const proto = HTMLDialogElement.prototype;
    const saved = ["showModal", "close"].map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)]);
    const showModal = vi.fn(function showModal() {
      this.setAttribute("open", "");
    });
    const close = vi.fn(function close() {
      this.removeAttribute("open");
      setTimeout(() => this.dispatchEvent(new Event("close")), 0);
    });
    Object.defineProperty(proto, "showModal", { configurable: true, value: showModal });
    Object.defineProperty(proto, "close", { configurable: true, value: close });
    const restore = () => {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(proto, name, descriptor);
        else delete proto[name];
      }
    };
    return { showModal, close, restore };
  }
  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("uses the native showModal()/close() when the browser has them", async () => {
    const native = mockNativeDialog();
    try {
      const view = build(withImages(CONFIG));
      thumb(view).click();
      expect(native.showModal).toHaveBeenCalledTimes(1);
      expect(lightbox().hasAttribute("role")).toBe(false);
      // Esc in a native dialog arrives as `cancel`
      const cancel = new Event("cancel", { cancelable: true });
      lightbox().dispatchEvent(cancel);
      expect(cancel.defaultPrevented).toBe(true);
      expect(native.close).toHaveBeenCalledTimes(1);
      expect(isOpen()).toBe(false);
      expect(document.activeElement).toBe(thumb(view));
      await nextTask();
      expect(root.style.getPropertyValue("overflow")).toBe("");
      // the browser closing the dialog by itself (no `open`, then `close`) still restores the page
      thumb(view).click();
      lightbox().removeAttribute("open");
      lightbox().dispatchEvent(new Event("close"));
      expect(root.style.getPropertyValue("overflow")).toBe("");
      expect(document.activeElement).toBe(thumb(view));
      expect(native.close).toHaveBeenCalledTimes(1);
    } finally {
      native.restore();
    }
  });

  it("a late native `close` event does not close a lightbox that was opened again", async () => {
    const native = mockNativeDialog();
    try {
      const view = build(withImages(CONFIG));
      thumb(view).click();
      closeButton().click();
      thumb(view).click();
      expect(native.showModal).toHaveBeenCalledTimes(2);
      await nextTask();
      expect(isOpen()).toBe(true);
      expect(root.style.getPropertyValue("overflow")).toBe("hidden");
      expect(document.activeElement).toBe(closeButton());
      key("Escape");
      await nextTask();
      expect(isOpen()).toBe(false);
      expect(root.style.getPropertyValue("overflow")).toBe("");
    } finally {
      native.restore();
    }
  });

  it("without a card image there is no thumbnail and the heading stays where it was", () => {
    const view = build(CONFIG);
    expect(thumb(view)).toBeNull();
    const gift = view.root.querySelector(".dyska-gift");
    expect([...gift.children].map((n) => n.className)).toEqual(["dyska-title", "dyska-hint", "dyska-stepper", "dyska-notes"]);
  });
});

// Shoptet cuts fit the uploaded image into a fixed 4:3 frame (detail 423 x 318, big 1024 x 768, measured on a live shop)
// without upscaling and fill the rest with opaque white; the block shows only the uploaded image.
describe("cut frames: contentRect / cropRect / coverZoom", () => {
  const near = (actual, expected) => {
    expect(Object.keys(actual)).toEqual(Object.keys(expected));
    for (const name of Object.keys(expected)) expect(actual[name], name).toBeCloseTo(expected[name], 6);
  };

  it("a square image in a 4:3 cut is centred and not upscaled", () => {
    // measured: the 260 x 260 default coin in the detail cut covers x 82-341, y 29-288; white around it
    near(contentRect({ width: 260, height: 260 }, 423, 318), { x: 81.5, y: 29, width: 260, height: 260 });
    near(contentRect({ width: 260, height: 260 }, 1024, 768), { x: 382, y: 254, width: 260, height: 260 });
  });

  it("an image larger than the cut is scaled down to fit it", () => {
    near(contentRect({ width: 2000, height: 2000 }, 423, 318), { x: 52.5, y: 0, width: 318, height: 318 });
    near(contentRect({ width: 800, height: 600 }, 423, 318), { x: 0, y: 0.375, width: 423, height: 317.25 });
    near(contentRect({ width: 4000, height: 1000 }, 1024, 768), { x: 0, y: 256, width: 1024, height: 256 });
  });

  it("a portrait image", () => {
    near(contentRect({ width: 300, height: 600 }, 423, 318), { x: 132, y: 0, width: 159, height: 318 });
    near(contentRect({ width: 300, height: 600 }, 1024, 768), { x: 362, y: 84, width: 300, height: 600 });
  });

  it("missing or invalid sizes give null (the image is drawn as before)", () => {
    for (const image of [{}, { width: 260 }, { height: 260 }, { width: 0, height: 260 }, { width: 260.5, height: 260 }, { width: "260", height: 260 }, { width: 4001, height: 10 }, null]) {
      expect(contentRect(image, 423, 318), JSON.stringify(image)).toBeNull();
    }
    for (const [w, h] of [[0, 318], [423, 0], [undefined, undefined], [Number.NaN, 318]]) {
      expect(contentRect({ width: 260, height: 260 }, w, h)).toBeNull();
    }
    expect(cropRect({}, 423, 318)).toBeNull();
    expect(coverZoom({}, 423, 318)).toBe(1);
    expect(coverZoom({ width: 260, height: 260 }, 0, 0)).toBe(1);
  });

  it("cropRect leaves out 2 cut pixels on each side that borders the frame, none on the others", () => {
    near(cropRect({ width: 260, height: 260 }, 423, 318), { x: 83.5, y: 31, width: 256, height: 256 });
    near(cropRect({ width: 2000, height: 2000 }, 423, 318), { x: 54.5, y: 0, width: 314, height: 318 });
    // a rounding remainder of a fraction of a pixel still counts as frame
    near(cropRect({ width: 800, height: 600 }, 423, 318), { x: 0, y: 2.375, width: 423, height: 313.25 });
    // no frame at all (the cut has the image's own aspect ratio): nothing to crop
    expect(cropRect({ width: 423, height: 318 }, 423, 318)).toBeNull();
    expect(cropRect({ width: 1600, height: 1200 }, 1024, 768)).toBeNull();
    // nothing would be left
    expect(cropRect({ width: 3, height: 3 }, 423, 318)).toBeNull();
  });

  it("coverZoom makes the uploaded image cover a square box that shows the cut with object-fit: cover", () => {
    expect(coverZoom({ width: 260, height: 260 }, 423, 318)).toBeCloseTo(318 / 256, 9);
    expect(coverZoom({ width: 2000, height: 2000 }, 423, 318)).toBeCloseTo(318 / 314, 9);
    expect(coverZoom({ width: 300, height: 600 }, 423, 318)).toBeCloseTo(318 / 155, 9);
    expect(coverZoom({ width: 800, height: 600 }, 423, 318)).toBeCloseTo(318 / 313.25, 9);
    expect(coverZoom({ width: 423, height: 318 }, 423, 318)).toBe(1);
    // check against the geometry: the cut drawn with cover in a 58 px box and zoomed around the centre puts the crop
    // rectangle's shorter side exactly on the box
    for (const [image, cutW, cutH] of [[{ width: 260, height: 260 }, 423, 318], [{ width: 300, height: 600 }, 423, 318], [{ width: 500, height: 100 }, 423, 318]]) {
      const rect = cropRect(image, cutW, cutH);
      const cover = 58 / Math.min(cutW, cutH);
      const zoom = coverZoom(image, cutW, cutH);
      expect(Math.min(rect.width, rect.height) * cover * zoom).toBeCloseTo(58, 9);
      expect(Math.max(rect.width, rect.height) * cover * zoom).toBeGreaterThanOrEqual(58 - 1e-9);
    }
  });
});

describe("cut frames: rendering after the image has loaded", () => {
  const COIN = { width: 260, height: 260 };
  const withSizes = (config) => {
    const raw = withImages(config);
    raw.carriers.tips = raw.carriers.tips.map((tip) => ({ ...tip, image: { ...tip.image, ...COIN } }));
    raw.carriers.parcelProtection.image = { ...raw.carriers.parcelProtection.image, width: 300, height: 600 };
    return raw;
  };
  const load = (img, width, height) => {
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: width });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: height });
    img.dispatchEvent(new Event("load"));
  };

  it("before the load no image is cropped; images with sizes are hidden (data-pending) so the white frame never flashes", () => {
    const view = build(withSizes(CONFIG));
    for (const img of view.root.querySelectorAll("img")) {
      expect(img.hasAttribute("data-crop")).toBe(false);
      expect(img.hasAttribute("style")).toBe(false);
    }
    // coins and parcel protection have sizes; the card (800 x 600) too; priority shipping has none
    expect([...view.root.querySelectorAll(".dyska-coin-img")].every((img) => img.hasAttribute("data-pending"))).toBe(true);
    expect(view.root.querySelector(".dyska-thumb-img").hasAttribute("data-pending")).toBe(true);
    const services = [...view.root.querySelectorAll(".dyska-service-img")];
    expect(services.map((img) => img.hasAttribute("data-pending"))).toEqual([true, false]);
    // without sizes nothing is hidden: the image cannot be cropped and is drawn as before
    const plain = build(withImages(CONFIG));
    expect(plain.root.querySelectorAll(".dyska-coin-img[data-pending], .dyska-service-img[data-pending]")).toHaveLength(0);
  });

  it("the pending state is cleared on load, whether or not the image is cropped, and on error", () => {
    const view = build(withSizes(CONFIG));
    const [cropped, unknown, broken] = view.root.querySelectorAll(".dyska-coin-img");
    load(cropped, 423, 318);
    expect(cropped.hasAttribute("data-pending")).toBe(false);
    expect(cropped.hasAttribute("data-crop")).toBe(true);
    load(unknown, 0, 0);
    expect(unknown.hasAttribute("data-pending")).toBe(false);
    expect(unknown.hasAttribute("data-crop")).toBe(false);
    broken.dispatchEvent(new Event("error"));
    expect(broken.hasAttribute("data-pending")).toBe(false);
    expect(broken.hasAttribute("data-crop")).toBe(false);
    expect(broken.hasAttribute("style")).toBe(false);
  });

  it("a zoom above MAX_COVER_ZOOM is not applied: a very wide image is drawn as before", () => {
    // 800 x 100 in the detail cut: 423 x 52.875, cropped to 48.875 px high, zoom 318 / 48.875 = 6.5
    expect(MAX_COVER_ZOOM).toBe(2.5);
    expect(coverZoom({ width: 800, height: 100 }, 423, 318)).toBeCloseTo(318 / 48.875, 9);
    const raw = withImages(CONFIG);
    raw.carriers.tips[0].image = { ...raw.carriers.tips[0].image, width: 800, height: 100 };
    raw.carriers.parcelProtection.image = { ...raw.carriers.parcelProtection.image, width: 100, height: 800 };
    const view = build(raw);
    for (const img of [view.root.querySelector(".dyska-coin-img"), view.root.querySelector(".dyska-service-img")]) {
      load(img, 423, 318);
      expect(img.hasAttribute("data-crop")).toBe(false);
      expect(img.hasAttribute("style")).toBe(false);
      expect(img.hasAttribute("data-pending")).toBe(false);
    }
    // the portrait 300 x 600 (zoom 2.05) is still below the cap
    const fine = build(withSizes(CONFIG)).root.querySelector(".dyska-service-img");
    load(fine, 423, 318);
    expect(fine.hasAttribute("data-crop")).toBe(true);
  });

  it("a loaded coin, service and card thumbnail get the zoom that hides the white frame", () => {
    const view = build(withSizes(CONFIG));
    const coin = view.root.querySelector(".dyska-coin-img");
    load(coin, 423, 318);
    expect(coin.hasAttribute("data-crop")).toBe(true);
    expect(coin.style.getPropertyValue("--dyska-zoom")).toBe((318 / 256).toFixed(4));
    const service = view.root.querySelector(".dyska-service-img");
    load(service, 423, 318);
    expect(service.style.getPropertyValue("--dyska-zoom")).toBe((318 / 155).toFixed(4));
    // the card is 800 x 600: its detail cut has a sub-pixel frame at the top and bottom
    const card = view.root.querySelector(".dyska-thumb-img");
    load(card, 423, 318);
    expect(card.style.getPropertyValue("--dyska-zoom")).toBe((318 / 313.25).toFixed(4));
    // only the variable, no sizes or transforms inline (the stylesheet draws it, see styles.test.js)
    expect(coin.style.length).toBe(1);
    // the other coins have not loaded yet
    expect(view.root.querySelectorAll(".dyska-coin-img[data-crop]")).toHaveLength(1);
  });

  it("without sizes, or when the cut has no frame, the loaded image is drawn as before", () => {
    const view = build(withImages(CONFIG));
    const coin = view.root.querySelector(".dyska-coin-img");
    load(coin, 423, 318);
    expect(coin.hasAttribute("data-crop")).toBe(false);
    expect(coin.hasAttribute("style")).toBe(false);
    const raw = withImages(CONFIG);
    raw.carriers.tips[0].image = { ...raw.carriers.tips[0].image, width: 846, height: 636 };
    const fitting = build(raw).root.querySelector(".dyska-coin-img");
    load(fitting, 423, 318);
    expect(fitting.hasAttribute("data-crop")).toBe(false);
    // natural size unknown (0 x 0)
    const unknown = build(withSizes(CONFIG)).root.querySelector(".dyska-coin-img");
    load(unknown, 0, 0);
    expect(unknown.hasAttribute("data-crop")).toBe(false);
  });

  it("the lightbox clips the frame of the full image and lets it grow by the frame", () => {
    const view = build(withImages(CONFIG));
    view.root.querySelector(".dyska-thumb").click();
    const picture = lightbox().querySelector("img");
    expect(picture.hasAttribute("data-crop")).toBe(false);
    expect(picture.hasAttribute("data-pending")).toBe(true);
    // 800 x 600 in the big cut 1024 x 768: x 112-911, y 84-683; 2 px less on each side
    load(picture, 1024, 768);
    expect(picture.hasAttribute("data-crop")).toBe(true);
    const vars = ["--dyska-fit-w", "--dyska-fit-h", "--dyska-crop-x", "--dyska-crop-y"].map((name) => picture.style.getPropertyValue(name));
    expect(vars).toEqual([(1024 / 796).toFixed(4), (768 / 596).toFixed(4), `${((114 / 1024) * 100).toFixed(4)}%`, `${((86 / 768) * 100).toFixed(4)}%`]);
    // the image keeps its own aspect ratio hint and the dialog keeps working: Esc closes, focus returns
    expect([picture.getAttribute("width"), picture.getAttribute("height")]).toEqual(["800", "600"]);
    key("Escape");
    expect(isOpen()).toBe(false);
    // reopening the same image keeps the crop (the browser may not fire load again for the same src)
    view.root.querySelector(".dyska-thumb").click();
    expect(picture.hasAttribute("data-crop")).toBe(true);
  });

  it("the lightbox drops the crop of the previous image when another one is opened, and needs sizes", () => {
    const box = createLightbox({ label: "Kartička", closeLabel: "Zavřít" });
    const first = readImage(image("card", { width: 800, height: 600 }));
    const second = readImage(image("other"));
    box.open(first, null);
    const picture = lightbox().querySelector("img");
    load(picture, 1024, 768);
    expect(picture.hasAttribute("data-crop")).toBe(true);
    box.close();
    box.open(second, null);
    expect(picture.hasAttribute("data-crop")).toBe(false);
    expect(picture.style.length).toBe(0);
    load(picture, 1024, 768);
    expect(picture.hasAttribute("data-crop")).toBe(false);
    box.destroy();
  });

  it("the lightbox hides a new image with sizes until its load or error, and keeps one without sizes visible", () => {
    const box = createLightbox({ label: "Kartička", closeLabel: "Zavřít" });
    const sized = readImage(image("card", { width: 800, height: 600 }));
    const other = readImage(image("other", { width: 600, height: 600 }));
    const plain = readImage(image("plain"));
    box.open(sized, null);
    const picture = lightbox().querySelector("img");
    expect(picture.hasAttribute("data-pending")).toBe(true);
    load(picture, 1024, 768);
    expect(picture.hasAttribute("data-pending")).toBe(false);
    expect(picture.hasAttribute("data-crop")).toBe(true);
    // reopening the same image: already decided, not hidden again
    box.close();
    box.open(sized, null);
    expect(picture.hasAttribute("data-pending")).toBe(false);
    // another image: hidden until it fails to load, then shown as before (uncropped)
    box.close();
    box.open(other, null);
    expect(picture.hasAttribute("data-pending")).toBe(true);
    expect(picture.hasAttribute("data-crop")).toBe(false);
    picture.dispatchEvent(new Event("error"));
    expect(picture.hasAttribute("data-pending")).toBe(false);
    expect(picture.hasAttribute("data-crop")).toBe(false);
    // without sizes there is nothing to decide: never hidden
    box.close();
    box.open(plain, null);
    expect(picture.hasAttribute("data-pending")).toBe(false);
    box.destroy();
  });

  it("the lightbox crops at once, without hiding, a file already loaded under the same URL", () => {
    const box = createLightbox({ label: "Kartička", closeLabel: "Zavřít" });
    box.open(readImage(image("card", { width: 800, height: 600 })), null);
    const picture = lightbox().querySelector("img");
    load(picture, 1024, 768);
    Object.defineProperty(picture, "complete", { configurable: true, value: true });
    box.close();
    // a new image object (e.g. after a re-render) with the same full URL
    box.open(readImage(image("card", { width: 800, height: 600 })), null);
    expect(picture.hasAttribute("data-pending")).toBe(false);
    expect(picture.hasAttribute("data-crop")).toBe(true);
    box.destroy();
  });
});

describe("backward compatibility: no images", () => {
  it("renders no image, icon, dialog or image class", () => {
    const view = build(CONFIG);
    view.update({ ...STATE, tipCode: "DYSKA-TIP-1000", cardCount: 1, texts: [""] });
    expect(view.root.querySelectorAll("img, svg, dialog, .dyska-thumb, .dyska-gift-head, .dyska-coin--image, .dyska-service--image")).toHaveLength(0);
    for (const coin of view.root.querySelectorAll(".dyska-coin")) expect(coin.children).toHaveLength(0);
    expect(lightboxes()).toHaveLength(0);
  });

  // Markup changes made later on purpose, for the stylesheet (see styles.js): the texts are <div>s instead of <p>s
  // (template rules such as #content p), the coin group carries the coin count (data-count, the coin columns), and the
  // default parcel protection hint no longer speaks of insurance (i18n.js).
  const laterMarkup = (html) => {
    const coins = html.split('class="dyska-coin"').length - 1;
    return html
      .replaceAll("<p class=", "<div class=")
      .replaceAll("</p>", "</div>")
      .replace(/(<div class="dyska-coins" role="group" aria-label="[^"]*")>/, `$1 data-count="${coins}">`)
      .replaceAll("Pojištění zásilky pro případ ztráty nebo poškození.", "Náhrada pro případ ztráty nebo poškození zásilky.")
      .replaceAll("Poistenie zásielky pre prípad straty alebo poškodenia.", "Náhrada pre prípad straty alebo poškodenia zásielky.");
  };

  it("renders exactly the DOM of release 0.4.0 (outerHTML against a fixture captured from commit f9b1b6c)", () => {
    const file = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "view-no-images.json");
    const fixture = JSON.parse(readFileSync(file, "utf8"));
    const current = renderScenarios({ normalizeConfig, textsFor, createView });
    expect(Object.keys(fixture)).toEqual(["initial", "selected", "busy-slovak-customised", "single-card-hidden"]);
    expect(Object.keys(current)).toEqual(Object.keys(fixture));
    for (const name of Object.keys(fixture)) {
      expect(laterMarkup(fixture[name]), name).toContain('data-count="4"');
      expect(current[name], name).toBe(laterMarkup(fixture[name]));
    }
  });
});

describe("end to end: images per store currency", () => {
  let handle;
  afterEach(() => {
    handle?.destroy();
    handle = null;
    resetDom();
    uninstallShoptet();
    delete globalThis.fetch;
    setPath("/");
  });

  async function boot(shopOptions) {
    setPath("/kosik/");
    cartPage();
    installShoptet({ cart: [{ code: "NORM-1", quantity: 1 }], ...shopOptions });
    installFetch({ config: withImages(MULTI_CONFIG) });
    handle = start({ api: { base: "https://api.example" }, debounceMs: 20, cartOps: { timeoutMs: 400, pollMs: 5, refresh: vi.fn() } });
    await vi.waitFor(() => expect(document.querySelector("[data-dyska-root]")).not.toBeNull());
    return document.querySelector("[data-dyska-root]");
  }

  it("base-currency store: coins with images", async () => {
    const root = await boot({ currency: "CZK", language: "cs" });
    expect(root.querySelectorAll(".dyska-coin img")).toHaveLength(4);
    expect(root.querySelector(".dyska-thumb")).not.toBeNull();
  });

  it("foreign-currency store: coins without images, the card and services keep theirs", async () => {
    const root = await boot({ currency: "EUR", language: "sk", salesChannelGuid: GUID, chargedPrices: EUR_CHARGED });
    expect(root.querySelectorAll(".dyska-coin").length).toBeGreaterThan(0);
    expect(root.querySelectorAll(".dyska-coin img")).toHaveLength(0);
    expect(root.querySelectorAll(".dyska-coin--image")).toHaveLength(0);
    expect(root.querySelector(".dyska-thumb img").getAttribute("src")).toBe(`${CDN}/card-thumb.webp`);
    expect(root.querySelectorAll(".dyska-service img")).toHaveLength(2);
  });

  it("destroy removes an open lightbox too", async () => {
    const root = await boot({ currency: "CZK", language: "cs" });
    root.querySelector(".dyska-thumb").click();
    expect(lightboxes()).toHaveLength(1);
    handle.destroy();
    handle = null;
    expect(lightboxes()).toHaveLength(0);
    expect(document.querySelector("[data-dyska-root]")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("overflow")).toBe("");
  });
});
