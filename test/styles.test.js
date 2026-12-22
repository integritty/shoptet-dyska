import { afterEach, describe, expect, it } from "vitest";

import { normalizeConfig } from "../src/footer/config.js";
import { textsFor } from "../src/footer/i18n.js";
import { CSS_TEXT } from "../src/footer/styles.js";
import { createView } from "../src/footer/view.js";
import { CONFIG } from "./helpers.js";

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
});
