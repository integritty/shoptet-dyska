import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeConfig } from "../src/footer/config.js";
import { createPricing, offerFor } from "../src/footer/currency.js";
import { textsFor } from "../src/footer/i18n.js";
import { MAX_COVER_ZOOM, cdnImageUrl, contentRect, coverZoom, cropRect, readImage } from "../src/footer/image.js";
import { start } from "../src/footer/init.js";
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

const root = document.documentElement;

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.textContent = "";
  root.removeAttribute("style");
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

describe("view: gift card thumbnail and Shoptet's modal", () => {
  const thumb = (view) => view.root.querySelector(".dyska-thumb");

  // jsdom has no layout (offsetParent is always null): here an element is rendered when it is connected and not inside
  // a [hidden] element, which is what the block's own stylesheet does.
  let offsetParent;
  // What happened to each click once the block's handler had run; the default action (jsdom cannot navigate) is
  // cancelled afterwards, at the document.
  let clicks;
  const recordClick = (event) => {
    clicks.push(event.defaultPrevented);
    event.preventDefault();
  };
  // Shoptet's modal as the storefront has it: shoptet.modal.open(options) hands the options to $.colorbox, and
  // shoptet.modal.config holds the sizes Shoptet opens its own images with.
  const STOREFRONT_CONFIG = { opacity: 0.65, maxWidth: "98%", maxHeight: "95%", initialWidth: 700, initialHeight: 480 };
  const installModal = (open = vi.fn(), config = STOREFRONT_CONFIG) => {
    globalThis.shoptet = { modal: { open, close: vi.fn(), config } };
    return globalThis.shoptet.modal;
  };
  beforeEach(() => {
    offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      configurable: true,
      get() {
        return this.isConnected && !this.closest("[hidden]") ? document.body : null;
      },
    });
    clicks = [];
    document.addEventListener("click", recordClick);
  });
  afterEach(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", offsetParent);
    document.removeEventListener("click", recordClick);
    delete globalThis.shoptet;
  });

  it("shows a 92x92 thumbnail link to the full image with a magnifier next to the title and hint", () => {
    installModal();
    const view = build(withImages(CONFIG));
    const link = thumb(view);
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(`${CDN}/card.webp`);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("aria-label")).toBe("Zvětšit náhled kartičky");
    expect(link.getAttribute("aria-haspopup")).toBe("dialog");
    const img = link.querySelector("img");
    expect([img.getAttribute("alt"), img.getAttribute("width"), img.getAttribute("height")]).toEqual(["", "92", "92"]);
    expect(img.getAttribute("src")).toBe(`${CDN}/card-thumb.webp`);
    const icon = link.querySelector("svg");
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

  it("a click opens the full image in shoptet.modal.open (photo, caption, Shoptet's own size limits) instead of the link", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    thumb(view).click();
    expect(modal.open).toHaveBeenCalledTimes(1);
    const [options] = modal.open.mock.calls[0];
    expect(options).toEqual({
      href: `${CDN}/card.webp`,
      photo: true,
      title: "Dárková kartička",
      maxWidth: "98%",
      maxHeight: "95%",
      onClosed: expect.any(Function),
    });
    // called as a method of shoptet.modal
    expect(modal.open.mock.contexts[0]).toBe(modal);
    expect(clicks).toEqual([true]);
    // the block adds nothing of its own to the page: no dialog, no scroll lock, no listeners that would need cleaning up
    expect(document.querySelectorAll("dialog, [role=dialog]")).toHaveLength(0);
    expect([...document.body.children]).toEqual([view.root]);
    expect(root.hasAttribute("style")).toBe(false);
  });

  it("takes the size limits from shoptet.modal.config, falling back to 95% for each", () => {
    const throwing = {
      get maxWidth() {
        throw new Error("no");
      },
    };
    const cases = [
      [{ maxWidth: "90%", maxHeight: "80%" }, ["90%", "80%"]],
      [{ maxWidth: "90%" }, ["90%", "95%"]],
      [undefined, ["95%", "95%"]],
      [null, ["95%", "95%"]],
      ["98%", ["95%", "95%"]],
      [{ maxWidth: "", maxHeight: 500 }, ["95%", "95%"]],
      [throwing, ["95%", "95%"]],
    ];
    for (const [index, [config, expected]] of cases.entries()) {
      // set up directly: installModal would put the storefront config in place of undefined
      const modal = { open: vi.fn(), config };
      globalThis.shoptet = { modal };
      const view = build(withImages(CONFIG));
      thumb(view).click();
      const [options] = modal.open.mock.calls[0];
      expect([options.maxWidth, options.maxHeight], `case ${index}`).toEqual(expected);
    }
    // a config that throws on access does not stop the modal
    const modal = installModal(vi.fn());
    Object.defineProperty(modal, "config", {
      get() {
        throw new Error("no");
      },
    });
    clicks = [];
    const view = build(withImages(CONFIG));
    thumb(view).click();
    expect([modal.open.mock.calls[0][0].maxWidth, modal.open.mock.calls[0][0].maxHeight]).toEqual(["95%", "95%"]);
    expect(clicks).toEqual([true]);
  });

  it("reads shoptet.modal at the click, not only when the block was built", () => {
    const view = build(withImages(CONFIG));
    expect(thumb(view).hasAttribute("aria-haspopup")).toBe(false);
    const modal = installModal();
    thumb(view).click();
    expect(modal.open).toHaveBeenCalledTimes(1);
    expect(clicks).toEqual([true]);
  });

  it("on close, colorbox's onClosed returns the focus to the thumbnail while it is rendered", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    thumb(view).click();
    const { onClosed } = modal.open.mock.calls[0][0];
    document.body.focus();
    const focus = vi.spyOn(thumb(view), "focus");
    onClosed();
    expect(document.activeElement).toBe(thumb(view));
    // the page is not scrolled to the thumbnail
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(view.root.hasAttribute("tabindex")).toBe(false);
    // a hidden block: the focus is not moved into it
    thumb(view).blur();
    view.update({ ...STATE, unavailable: true });
    onClosed();
    expect(document.activeElement).not.toBe(thumb(view));
    // hiding the block never closes a Shoptet modal (it may be someone else's)
    expect(modal.close).not.toHaveBeenCalled();
  });

  it("on close, the focus goes to the block when the thumbnail is no longer in the document", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    const link = thumb(view);
    link.click();
    link.remove();
    const focus = vi.spyOn(view.root, "focus");
    modal.open.mock.calls[0][0].onClosed();
    expect(document.activeElement).toBe(view.root);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(view.root.getAttribute("tabindex")).toBe("-1");
    // tabindex is there only for that focus
    view.root.blur();
    expect(view.root.hasAttribute("tabindex")).toBe(false);
  });

  it("on close, the focus goes to the block heading when the thumbnail is not rendered", () => {
    const modal = installModal();
    const view = build({ ...withImages(CONFIG), texts: { blockTitle: "Něco navíc" } });
    thumb(view).click();
    thumb(view).hidden = true;
    const heading = view.root.querySelector(".dyska-block-title");
    const focus = vi.spyOn(heading, "focus");
    modal.open.mock.calls[0][0].onClosed();
    expect(document.activeElement).toBe(heading);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(view.root.hasAttribute("tabindex")).toBe(false);
    heading.blur();
    expect(heading.hasAttribute("tabindex")).toBe(false);
  });

  it("on close after destroy, nothing gets the focus or a tabindex", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    thumb(view).click();
    view.destroy();
    views.splice(views.indexOf(view), 1);
    document.body.focus();
    modal.open.mock.calls[0][0].onClosed();
    expect(document.activeElement).toBe(document.body);
    expect(view.root.hasAttribute("tabindex")).toBe(false);
  });

  it("the caption is the card title with HTML escaped, because colorbox inserts the title as HTML", () => {
    const modal = installModal();
    const raw = { ...withImages(CONFIG), texts: { giftTitle: `<img src=x onerror="alert(1)"> & 'Kartička'` } };
    const view = build(raw);
    thumb(view).click();
    expect(modal.open.mock.calls[0][0].title).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;Kartička&#39;");
    // the heading itself is text, as before
    expect(view.root.querySelector("#dyska-gift-title").textContent.startsWith("<img src=x")).toBe(true);
  });

  it("uses Slovak labels in a Slovak store", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG), "sk");
    expect(thumb(view).getAttribute("aria-label")).toBe("Zväčšiť náhľad kartičky");
    thumb(view).click();
    expect(modal.open.mock.calls[0][0].title).toBe("Darčeková kartička");
  });

  it("the control label cannot be overridden by merchant texts", () => {
    const raw = { ...withImages(CONFIG), texts: { cardZoom: "<b>x</b>" } };
    expect(normalizeConfig(raw).texts).toEqual({});
    const view = build(raw);
    expect(thumb(view).getAttribute("aria-label")).toBe("Zvětšit náhled kartičky");
  });

  it("a click with a modifier key is left to the link (new tab or window)", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    for (const modifier of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
      thumb(view).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, [modifier]: true }));
    }
    expect(modal.open).not.toHaveBeenCalled();
    expect(clicks).toEqual([false, false, false, false]);
  });

  it("a click with another mouse button (middle, right) is left to the link and the browser", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    for (const button of [1, 2]) {
      thumb(view).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button }));
    }
    expect(modal.open).not.toHaveBeenCalled();
    expect(clicks).toEqual([false, false]);
  });

  it("without shoptet.modal the thumbnail is a plain link that opens the full image in a new tab", () => {
    for (const shop of [undefined, {}, { modal: {} }, { modal: { open: "no" } }]) {
      if (shop === undefined) delete globalThis.shoptet;
      else globalThis.shoptet = shop;
      clicks = [];
      const view = build(withImages(CONFIG));
      const link = thumb(view);
      expect(link.getAttribute("href")).toBe(`${CDN}/card.webp`);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("aria-label")).toBe("Zvětšit náhled kartičky");
      expect(link.hasAttribute("aria-haspopup")).toBe(false);
      link.click();
      // the click is not cancelled: the browser follows the link
      expect(clicks, JSON.stringify(shop)).toEqual([false]);
    }
  });

  it("a modal that fails to open leaves the click to the link", () => {
    installModal(
      vi.fn(() => {
        throw new TypeError("$.colorbox is not a function");
      }),
    );
    const view = build(withImages(CONFIG));
    thumb(view).click();
    expect(clicks).toEqual([false]);
  });

  it("only the validated CDN URL is ever passed to the modal or used as the link", () => {
    const modal = installModal();
    const config = normalizeConfig(withImages(CONFIG));
    config.giftCard = { ...config.giftCard, image: { thumb: `${CDN}/a.png`, full: "javascript:alert(1)" } };
    expect(thumb(build(config, "cs", true))).toBeNull();
    config.giftCard = { ...config.giftCard, image: { thumb: `${CDN}/a.png`, full: `${CDN}/a-big.png` } };
    const view = build(config, "cs", true);
    thumb(view).click();
    expect(modal.open.mock.calls[0][0].href).toBe(`${CDN}/a-big.png`);
  });

  it("destroy removes only the block", () => {
    const modal = installModal();
    const view = build(withImages(CONFIG));
    thumb(view).click();
    view.destroy();
    views.splice(views.indexOf(view), 1);
    expect(view.root.isConnected).toBe(false);
    expect(document.body.children).toHaveLength(0);
    expect(modal.close).not.toHaveBeenCalled();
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
});

describe("backward compatibility: no images", () => {
  it("renders no image, icon, dialog or image class", () => {
    const view = build(CONFIG);
    view.update({ ...STATE, tipCode: "DYSKA-TIP-1000", cardCount: 1, texts: [""] });
    expect(view.root.querySelectorAll("img, svg, a, dialog, .dyska-thumb, .dyska-gift-head, .dyska-coin--image, .dyska-service--image")).toHaveLength(0);
    for (const coin of view.root.querySelectorAll(".dyska-coin")) expect(coin.children).toHaveLength(0);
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

  it("the card thumbnail opens the full image in the storefront's shoptet.modal", async () => {
    const root = await boot({ currency: "CZK", language: "cs" });
    const open = vi.fn();
    globalThis.shoptet.modal = { open };
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    root.querySelector(".dyska-thumb").dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ href: `${CDN}/card.webp`, photo: true, title: "Dárková kartička" }));
    handle.destroy();
    handle = null;
    expect(document.querySelector("[data-dyska-root]")).toBeNull();
  });
});
