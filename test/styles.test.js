import { afterEach, describe, expect, it } from "vitest";

import { normalizeConfig } from "../src/footer/config.js";
import { textsFor } from "../src/footer/i18n.js";
import { COIN_COUNT_MAX, coinColumns, CSS_TEXT } from "../src/footer/styles.js";
import { createView } from "../src/footer/view.js";
import { CONFIG } from "./helpers.js";

const COIN_MIN = 84;
const COIN_GAP = 8;
const need = (cols) => cols * COIN_MIN + (cols - 1) * COIN_GAP;

// The min track size of the coin grid for n coins, as the stylesheet states it (the data-count rule, else the generic one).
function coinTrackText(n) {
  const own = new RegExp(`\\.dyska-coins\\[data-count="${n}"\\]\\{grid-template-columns:repeat\\(auto-fit,minmax\\((.*),1fr\\)\\)\\}`).exec(CSS_TEXT);
  return own ? own[1] : /\.dyska-block \.dyska-coins\{[^}]*grid-template-columns:repeat\(auto-fit,minmax\(([^,]*),1fr\)\)/.exec(CSS_TEXT)[1];
}

// Evaluates that track (clamp / calc arithmetic of px and 100%) for a container `width` px wide and returns the number of
// columns the coins take: auto-fit creates as many tracks as fit, empty tracks collapse.
function coinColumnsAt(n, width) {
  const expr = coinTrackText(n).replaceAll("100%", `(${width})`).replaceAll("px", "");
  expect(expr).toMatch(/^[\d\s().,+\-*/clamp]+$/);
  const track = new Function("clamp", `return ${expr};`)((min, value, max) => Math.max(min, Math.min(value, max)));
  const tracks = Math.max(1, Math.floor((width + COIN_GAP) / (track + COIN_GAP)));
  return Math.min(n, tracks);
}

afterEach(() => {
  document.head.textContent = "";
  document.body.textContent = "";
});

describe("styles", () => {
  it("[hidden] inside the block always wins over component display rules (text of the rule)", () => {
    // Every rule that sets `display` on a block element has to lose against the [hidden] rule, which is !important.
    expect(CSS_TEXT).toMatch(/\.dyska-block\[hidden\],\.dyska-block \[hidden\]\{display:none !important\}/);
  });

  it("the service checkboxes reset the template's custom checkbox styling (native, in flow, visible)", () => {
    // Some templates hide native checkboxes (appearance:none; position:absolute) and draw their own; our grid layout needs them in flow.
    const rule = /\.dyska-block \.dyska-service input\{([^}]*)\}/.exec(CSS_TEXT)[1];
    expect(rule).toContain("position:static");
    expect(rule).toContain("appearance:auto");
    expect(rule).toContain("opacity:1");
  });

  it("item images have fixed sizes and motion is switched off for prefers-reduced-motion", () => {
    expect(CSS_TEXT).toMatch(/\.dyska-block img\.dyska-coin-img\{[^}]*width:58px !important;height:58px !important/);
    expect(CSS_TEXT).toMatch(/\.dyska-block \.dyska-thumb\{[^}]*width:92px;height:92px/);
    expect(CSS_TEXT).toMatch(/\.dyska-block img\.dyska-thumb-img\{[^}]*width:100% !important;height:100% !important/);
    expect(CSS_TEXT).toMatch(/\.dyska-block img\.dyska-service-img\{[^}]*width:40px !important;height:40px !important/);
    for (const name of ["coin-img", "service-img", "thumb-img"]) {
      const rule = new RegExp(`img\\.dyska-${name}\\{([^}]*)\\}`).exec(CSS_TEXT)[1];
      for (const part of ["max-width:none", "max-height:none", "min-width:0", "margin:0", "padding:0", "border:0", "object-fit:cover"]) {
        expect(rule, `${name} ${part}`).toContain(part);
      }
      // !important only on width and height
      expect(rule.match(/!important/g)).toHaveLength(2);
    }
    const reduced = /@media \(prefers-reduced-motion:reduce\)\{(.*)\}\n/.exec(CSS_TEXT)[1];
    for (const selector of [".dyska-coin{transition:none}", ".dyska-thumb-img{transition:none}", ".dyska-lightbox{animation:none}"]) {
      expect(reduced).toContain(selector);
    }
  });

  it("loaded item images marked data-crop show only the uploaded image, not the white frame of the cut", () => {
    // zoomed with the `scale` property (composes with the thumbnail hover transform, which stays a transform)
    expect(CSS_TEXT).toContain(".dyska-block img[data-crop]{scale:var(--dyska-zoom)}");
    expect(CSS_TEXT).toContain(".dyska-block .dyska-thumb:hover img.dyska-thumb-img{transform:scale(1.05)}");
    // coin and service images clip themselves in their unscaled coordinates; the thumbnail button clips its image
    expect(CSS_TEXT).toContain(".dyska-block img.dyska-coin-img[data-crop]{clip-path:circle(calc(50% / var(--dyska-zoom)))}");
    expect(CSS_TEXT).toMatch(/\.dyska-block \.dyska-thumb\{[^}]*overflow:hidden/);
    // `scale` enlarges the painted box (page overflow): every zoomed image has a clipping parent. The coin button and
    // the service image wrapper use overflow:clip with overflow:hidden as fallback (declared first); the service row
    // itself is not clipped (the checkbox focus outline stays visible).
    expect(CSS_TEXT).toMatch(/\.dyska-block \.dyska-coin--image\{[^}]*overflow:hidden;overflow:clip[;}]/);
    const media = /\.dyska-block \.dyska-service-media\{([^}]*)\}/.exec(CSS_TEXT)[1];
    for (const part of ["display:block", "grid-row:span 2", "width:40px", "height:40px", "overflow:hidden;overflow:clip", "border-radius:calc(var(--dyska-radius) / 2)"]) {
      expect(media, part).toContain(part);
    }
    expect(CSS_TEXT).not.toMatch(/\.dyska-service(--image)?\{[^}]*overflow/);
    expect(CSS_TEXT).not.toMatch(/img\.dyska-service-img\{[^}]*grid-row/);
    // the template's img{transition:all} must not animate the zoom
    for (const name of ["coin-img", "service-img", "lightbox-img"]) {
      expect(new RegExp(`img\\.dyska-${name}\\{([^}]*)\\}`).exec(CSS_TEXT)[1], name).toContain("transition:none");
    }
    // images with known sizes stay hidden until the load has decided the crop (the box keeps its size)
    expect(CSS_TEXT).toContain(".dyska-block img[data-pending]{visibility:hidden}");
    expect(CSS_TEXT).toContain(".dyska-lightbox img.dyska-lightbox-img[data-pending]{visibility:hidden}");
    // the lightbox image grows by the frame and clips it; the overlay hides what overflows
    expect(CSS_TEXT).toContain(
      ".dyska-lightbox img.dyska-lightbox-img[data-crop]{flex:none;max-width:calc(100% * var(--dyska-fit-w));max-height:calc(100% * var(--dyska-fit-h));clip-path:inset(var(--dyska-crop-y) var(--dyska-crop-x) round var(--dyska-radius,8px))}",
    );
    expect(/\n\.dyska-lightbox\{([^}]*)\}/.exec(CSS_TEXT)[1]).toContain("overflow:hidden");
    // every crop rule needs data-crop, so an image that has not loaded (or has no sizes) is drawn as before
    for (const rule of CSS_TEXT.match(/[^\n}]*(?:--dyska-zoom|--dyska-fit|--dyska-crop)[^\n]*/g)) expect(rule).toMatch(/^[^{]*\[data-crop\]\{/);
  });

  it("icons are drawn with stroke only, from the stylesheet (template svg / path fills cannot override it)", () => {
    expect(CSS_TEXT).toContain(".dyska-block .dyska-thumb-icon,.dyska-block .dyska-thumb-icon *{fill:none;stroke:currentColor;");
    expect(CSS_TEXT).toContain(".dyska-lightbox .dyska-lightbox-close-icon,.dyska-lightbox .dyska-lightbox-close-icon *{fill:none;stroke:currentColor;");
  });

  it("the lightbox is on top of everything and keeps scrolling to itself", () => {
    const rule = /\n\.dyska-lightbox\{([^}]*)\}/.exec(CSS_TEXT)[1];
    expect(rule).toContain("z-index:2147483647");
    expect(rule).toContain("overscroll-behavior:contain");
  });

  it("a closed lightbox is not displayed (the rule is !important against template dialog styles)", () => {
    expect(CSS_TEXT).toContain(".dyska-lightbox:not([open]){display:none !important}");
    const style = document.createElement("style");
    style.textContent = CSS_TEXT;
    document.head.appendChild(style);
    const dialog = document.createElement("dialog");
    dialog.className = "dyska-lightbox";
    document.body.appendChild(dialog);
    expect(getComputedStyle(dialog).display).toBe("none");
    dialog.setAttribute("open", "");
    expect(getComputedStyle(dialog).display).toBe("flex");
  });

  it("hidden elements are not displayed once the stylesheet is in the document", () => {
    const style = document.createElement("style");
    style.textContent = CSS_TEXT;
    document.head.appendChild(style);
    const config = normalizeConfig(CONFIG);
    const view = createView({ config, text: textsFor("cs"), fmt: (m) => String(m), handlers: {} });
    document.body.appendChild(view.root);
    view.update({ visible: true, busy: false, error: false, tipCode: null, services: {}, cardCount: 0, texts: [], orphans: 0 });
    const hidden = view.root.querySelectorAll("[hidden]");
    expect(hidden.length).toBeGreaterThan(0);
    for (const node of hidden) expect(getComputedStyle(node).display, node.className).toBe("none");
    // The orphan notice is shown when there are orphans.
    view.update({ visible: true, busy: false, error: false, tipCode: null, services: {}, cardCount: 0, texts: [], orphans: 2 });
    const notice = view.root.querySelector(".dyska-orphans");
    expect(notice.hidden).toBe(false);
    expect(getComputedStyle(notice).display).toBe("flex");
  });

  it("coin column counts never leave a single coin on the last row", () => {
    expect(COIN_COUNT_MAX).toBe(8);
    expect(coinColumns(1)).toEqual([]);
    expect(coinColumns(4)).toEqual([4, 2]);
    expect(coinColumns(5)).toEqual([5, 3]);
    expect(coinColumns(7)).toEqual([7, 4]);
    expect(coinColumns(8)).toEqual([8, 4, 3, 2]);
    for (let n = 2; n <= COIN_COUNT_MAX; n += 1) {
      expect(coinColumns(n)[0], `${n}`).toBe(n);
      for (const cols of coinColumns(n)) expect(n % cols, `${n} coins in ${cols} columns`).not.toBe(1);
    }
  });

  it("the coin grid takes the widest orphan-free column count that fits, else as many columns as fit (1-8 coins)", () => {
    for (let n = 1; n <= COIN_COUNT_MAX; n += 1) {
      for (let width = 160; width <= 1200; width += 0.25) {
        const cols = coinColumnsAt(n, width);
        const fitting = [n, ...coinColumns(n)].filter((c) => need(c) <= width);
        const expected = fitting.length > 0 ? Math.max(...fitting) : Math.min(n, Math.max(1, Math.floor((width + COIN_GAP) / (COIN_MIN + COIN_GAP))));
        expect(cols, `${n} coins at ${width} px`).toBe(expected);
        // Never narrower than a coin (no horizontal overflow), as long as one coin fits at all.
        expect((width - (cols - 1) * COIN_GAP) / cols, `${n} coins at ${width} px`).toBeGreaterThanOrEqual(COIN_MIN);
      }
    }
    // The case from the template test: 4 coins at 320-351 px viewports (3 + 1 before) are 2 x 2, and 4 in a row from 360 px.
    for (const width of [268, 300, 340, 359.98]) expect(coinColumnsAt(4, width)).toBe(2);
    for (const width of [360, 500]) expect(coinColumnsAt(4, width)).toBe(4);
    expect(coinColumnsAt(8, 400)).toBe(4);
    expect(coinColumnsAt(8, 300)).toBe(3);
  });

  it("the coin grid is never narrower than one coin (shrink-to-fit containers)", () => {
    expect(CSS_TEXT).toMatch(/\.dyska-block \.dyska-coins\{[^}]*min-width:84px/);
    const style = document.createElement("style");
    style.textContent = CSS_TEXT;
    document.head.appendChild(style);
    const view = createView({ config: normalizeConfig(CONFIG), text: textsFor("cs"), fmt: (m) => String(m), handlers: {} });
    document.body.appendChild(view.root);
    expect(getComputedStyle(view.root.querySelector(".dyska-coins")).minWidth).toBe("84px");
  });

  it("view.js marks the coin group with the coin count", () => {
    for (const count of [1, 4, 7]) {
      const tips = Array.from({ length: count }, (_, i) => ({ amount: (i + 1) * 1000, code: `DYSKA-TIP-${(i + 1) * 1000}` }));
      const config = normalizeConfig({ ...CONFIG, carriers: { ...CONFIG.carriers, tips } });
      const view = createView({ config, text: textsFor("cs"), fmt: (m) => String(m), handlers: {} });
      expect(view.root.querySelector(".dyska-coins").getAttribute("data-count")).toBe(String(count));
    }
  });

  it("the block texts are not <p> elements (template rules such as #content p { margin } would hit them)", () => {
    const config = normalizeConfig({ ...CONFIG, texts: { blockTitle: "Doplňky", blockSubtitle: "Vyberte si" } });
    const view = createView({ config, text: textsFor("cs", config.texts), fmt: (m) => String(m), handlers: {} });
    expect(view.root.querySelector("p")).toBeNull();
    for (const name of ["dyska-block-subtitle", "dyska-hint", "dyska-thanks", "dyska-error"]) {
      const node = view.root.querySelector(`.${name}`);
      expect(node, name).not.toBeNull();
      expect(node.tagName, name).toBe("DIV");
    }
  });

  it("the block resets type and the margins of its headings and labels against template rules", () => {
    const root = /\n\.dyska-block\{([^}]*)\}/.exec(CSS_TEXT)[1];
    for (const part of ["font-size:max(1em,14px)", "text-transform:none", "letter-spacing:normal"]) expect(root).toContain(part);
    expect(CSS_TEXT).toContain(
      ".dyska-block h2.dyska-block-title,.dyska-block h3.dyska-title,.dyska-block label.dyska-service,.dyska-block .dyska-note label{margin:0 !important;text-transform:none !important;letter-spacing:normal !important}",
    );
    for (const name of ["dyska-block-subtitle", "dyska-hint", "dyska-thanks", "dyska-error"]) {
      expect(new RegExp(`\\.dyska-block \\.${name}\\{margin:0;`).test(CSS_TEXT), name).toBe(true);
    }
    // Applied against id-selector template rules like those of Disco, Tango and Techno (id-selector div rules are out of
    // scope, see README "Template overrides").
    for (const name of ["dyska-block-title", "dyska-title"]) {
      expect(new RegExp(`\\.dyska-block \\.${name}\\{[^}]*line-height:1\\.25`).test(CSS_TEXT), name).toBe(true);
    }
    const template = document.createElement("style");
    template.textContent = "#content p,#content h2,#content h3,#content label{margin:0 0 22px;text-transform:uppercase;letter-spacing:2px}";
    const style = document.createElement("style");
    style.textContent = CSS_TEXT;
    document.head.append(template, style);
    const content = document.createElement("div");
    content.id = "content";
    document.body.appendChild(content);
    const config = normalizeConfig({ ...CONFIG, texts: { blockTitle: "Doplňky" } });
    const view = createView({ config, text: textsFor("cs", config.texts), fmt: (m) => String(m), handlers: {} });
    content.appendChild(view.root);
    view.update({ visible: true, busy: false, error: false, tipCode: null, services: {}, cardCount: 1, texts: [], orphans: 0 });
    for (const selector of [".dyska-block-title", ".dyska-tip .dyska-title", ".dyska-service", ".dyska-note label"]) {
      const computed = getComputedStyle(view.root.querySelector(selector));
      expect(computed.marginBottom, selector).toBe("0px");
      expect(computed.textTransform, selector).toBe("none");
      expect(computed.letterSpacing, selector).toBe("normal");
    }
  });
});
