import {
  BLOCK_ATTR,
  CARD_THUMB_SIZE,
  COIN_IMAGE_SIZE,
  HEX_COLOR_RE,
  MAX_CARDS,
  RADIUS_MAX,
  RADIUS_MIN,
  SERVICE_IMAGE_SIZE,
} from "./constants.js";
import { el, isShown, svg } from "./dom.js";
import { charCount, cutChars, escapeHtml } from "./format.js";
import { MAX_COVER_ZOOM, coverZoom, readImage } from "./image.js";
import { shoptetModal } from "./shoptet.js";

// Buttons are never `disabled` (that would drop keyboard focus); they carry aria-disabled and ignore clicks instead.
const isDisabled = (node) => node.getAttribute("aria-disabled") === "true";
const setDisabled = (node, value) => node.setAttribute("aria-disabled", value ? "true" : "false");

// Item images are validated again right before they are used, so nothing but the Shoptet CDN can ever be loaded
// (see readImage). Null when the item has no valid image; such an item is rendered exactly as without images.
const imageOf = (item) => (item ? readImage(item.image) : null);

// A decorative image (alt=""): the control next to it carries the text. Fixed size, so the layout does not move while it
// loads; loading, decoding and referrerpolicy are set before src, because an image starts loading once src is set.
// The thumb is a Shoptet cut with a white frame around the uploaded image (see contentRect): once it has loaded, the
// image is zoomed (`scale`, around its centre) so that only the uploaded image covers the square box, and the stylesheet
// clips it to the box (data-crop). A zoom above MAX_COVER_ZOOM (a very wide or tall uploaded image) is not applied.
// With the sizes known the image is hidden (data-pending, its box keeps its size) until the load has decided the crop,
// so the white frame never flashes; after an error it is shown as before. Without the sizes it is drawn as before.
function itemImage(image, size, className) {
  const node = el("img", {
    class: className,
    alt: "",
    width: size,
    height: size,
    loading: "lazy",
    decoding: "async",
    referrerpolicy: "no-referrer",
    "data-pending": image.width && image.height ? "" : null,
    src: image.thumb,
  });
  node.addEventListener("load", () => {
    const zoom = coverZoom(image, node.naturalWidth, node.naturalHeight);
    if (zoom > 1 && zoom <= MAX_COVER_ZOOM) {
      node.style.setProperty("--dyska-zoom", zoom.toFixed(4));
      node.setAttribute("data-crop", "");
    }
    node.removeAttribute("data-pending");
  });
  node.addEventListener("error", () => node.removeAttribute("data-pending"));
  return node;
}

// A coin with an image shows it above the amount; the button is still named by the amount (the image is decorative).
function buildCoin(tip, fmt, onClick) {
  const image = imageOf(tip);
  const props = { type: "button", class: image ? "dyska-coin dyska-coin--image" : "dyska-coin", "data-code": tip.code, "aria-pressed": "false" };
  if (!image) return el("button", { ...props, text: fmt(tip.amount), on: { click: onClick } });
  return el("button", { ...props, on: { click: onClick } }, [
    itemImage(image, COIN_IMAGE_SIZE, "dyska-coin-img"),
    el("span", { class: "dyska-coin-label", text: fmt(tip.amount) }),
  ]);
}

function buildTip(config, text, fmt, handlers, ui) {
  const buttons = config.tips.map((tip) =>
    buildCoin(tip, fmt, () => {
      if (!ui.busy) handlers.onTip(tip.code);
    }),
  );
  const titleId = "dyska-tip-title";
  const thanks = el("div", { class: "dyska-thanks", role: "status" });
  const section = el("section", { class: "dyska-card dyska-tip", "aria-labelledby": titleId }, [
    el("h3", { class: "dyska-title", id: titleId, text: text.tipTitle }),
    el("div", { class: "dyska-hint", text: text.tipHint }),
    // data-count selects the coin column rule (see coinColumns in styles.js).
    el("div", { class: "dyska-coins", role: "group", "aria-label": text.tipGroup, "data-count": buttons.length }, buttons),
    thanks,
  ]);
  return {
    section,
    update(state) {
      for (const button of buttons) {
        button.setAttribute("aria-pressed", button.dataset.code === state.tipCode ? "true" : "false");
        setDisabled(button, state.busy);
      }
      thanks.textContent = state.tipCode && config.tips.some((t) => t.code === state.tipCode) ? text.tipThanks : "";
    },
  };
}

function buildService(key, service, label, hint, fmt, handlers, ui) {
  const input = el("input", {
    type: "checkbox",
    "data-service": key,
    on: {
      change: () => {
        // A native checkbox toggles itself: undo that while a change is running.
        if (ui.busy) input.checked = !input.checked;
        else handlers.onService(key, input.checked);
      },
    },
  });
  const image = imageOf(service);
  const row = el("label", { class: image ? "dyska-service dyska-service--image" : "dyska-service" }, [
    input,
    // The wrapper clips the zoomed image (data-crop) to its rounded box, so it cannot overflow the row; the row itself
    // is not clipped, the checkbox focus outline stays visible.
    image ? el("span", { class: "dyska-service-media" }, [itemImage(image, SERVICE_IMAGE_SIZE, "dyska-service-img")]) : null,
    el("span", { class: "dyska-service-name", text: label }),
    el("span", { class: "dyska-price", text: fmt(service.price) }),
    el("span", { class: "dyska-service-hint", text: hint }),
  ]);
  return { row, input };
}

function buildServices(config, text, fmt, handlers, ui) {
  const parts = [];
  if (config.parcelProtection) {
    parts.push({ key: "parcelProtection", ...buildService("parcelProtection", config.parcelProtection, text.parcelProtection, text.parcelProtectionHint, fmt, handlers, ui) });
  }
  if (config.priorityShipping) {
    parts.push({ key: "priorityShipping", ...buildService("priorityShipping", config.priorityShipping, text.priorityShipping, text.priorityShippingHint, fmt, handlers, ui) });
  }
  if (parts.length === 0) return null;
  const titleId = "dyska-services-title";
  const section = el("section", { class: "dyska-card dyska-services", "aria-labelledby": titleId }, [
    el("h3", { class: "dyska-title", id: titleId, text: text.servicesTitle }),
    ...parts.map((part) => part.row),
  ]);
  return {
    section,
    update(state) {
      for (const part of parts) {
        part.input.checked = Boolean(state.services[part.key]);
        setDisabled(part.input, state.busy);
      }
    },
  };
}

function buildNote(index, total, maxLength, text, handlers) {
  const id = `dyska-note-${index}`;
  const counter = el("span", { class: "dyska-counter" });
  const textarea = el("textarea", {
    id,
    rows: 3,
    placeholder: text.notePlaceholder,
    "aria-describedby": `${id}-counter`,
    on: {
      input: () => {
        // The limit counts code points (like the backend), which the maxlength attribute cannot do.
        if (charCount(textarea.value) > maxLength) textarea.value = cutChars(textarea.value, maxLength);
        counter.textContent = `${charCount(textarea.value)} / ${maxLength}`;
        handlers.onNote(index, textarea.value);
      },
    },
  });
  counter.id = `${id}-counter`;
  counter.textContent = `0 / ${maxLength}`;
  const label = el("label", { for: id, text: text.noteLabel(index + 1, total) });
  const wrap = el("div", { class: "dyska-note" }, [label, textarea, counter]);
  return { wrap, textarea, counter, label };
}

// Magnifier icon of the card thumbnail, decorative (the link is named by its aria-label). Fill and stroke come from
// the stylesheet, where template rules for svg cannot override them.
function zoomIcon() {
  return svg("svg", { class: "dyska-thumb-icon", viewBox: "0 0 24 24", width: 16, height: 16, "aria-hidden": "true", focusable: "false" }, [
    svg("circle", { cx: 10.5, cy: 10.5, r: 6 }),
    svg("path", { d: "M15 15l5 5M10.5 8v5M8 10.5h5" }),
  ]);
}

// Where the focus goes when Shoptet's modal closes and the thumbnail is gone or no longer rendered: the block heading
// when the merchant set one, otherwise the block itself. tabindex="-1" is added only for this and removed again on
// blur, so the block DOM is otherwise unchanged. Nothing happens when the block itself is not rendered.
function focusBlock(root) {
  const target = [root.querySelector(".dyska-block-title"), root].find(isShown);
  if (!target) return;
  if (!target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
    target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
  }
  target.focus({ preventScroll: true });
}

// The size limits Shoptet opens its own images with (`shoptet.modal.config.maxWidth` / `maxHeight`, "98%" / "95%" on
// the storefront), so the card image opens the same way. A missing config or a value that is not a non-empty string
// falls back to "95%".
const MODAL_SIZE_FALLBACK = "95%";
function modalSize(modal, key) {
  let value;
  try {
    const config = modal.config;
    value = config && typeof config === "object" ? config[key] : undefined;
  } catch {
    value = undefined;
  }
  return typeof value === "string" && value.trim() !== "" ? value : MODAL_SIZE_FALLBACK;
}

// Opens the full card image in Shoptet's own modal (colorbox), like the storefront's other images. The modal shows
// the `big` cut as it is, white frame included. `title` is the caption, which colorbox inserts as HTML: the card title
// (a merchant text) is escaped. `onClosed` returns the focus to the thumbnail (or, when it is no longer rendered, to the
// block, see focusBlock), because a modal opened through `shoptet.modal.open` has no element of its own to return it
// to; preventScroll keeps the page where the visitor left it. Only a plain primary click opens the modal: another
// button, a click with a modifier key, a page without the modal or a modal that fails to open leave the click to the
// link (the full image opens in a new tab).
function openCardImage(event, image, title, thumb, root) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const modal = shoptetModal();
  if (!modal) return;
  try {
    modal.open({
      href: image.full,
      photo: true,
      title: escapeHtml(title),
      maxWidth: modalSize(modal, "maxWidth"),
      maxHeight: modalSize(modal, "maxHeight"),
      onClosed: () => {
        if (isShown(thumb)) thumb.focus({ preventScroll: true });
        else focusBlock(root());
      },
    });
  } catch {
    return;
  }
  event.preventDefault();
}

// Card title and hint, with the card thumbnail in front of them when the card has an image. Without an image they stay
// direct children of the card section, as before images existed. The thumbnail is a link to the full image (a real
// control that always does something, like the storefront's own enlargeable images): the click opens Shoptet's modal,
// and without the modal the link itself opens the image in a new tab.
const GIFT_TITLE_ID = "dyska-gift-title";

function giftHeading(gift, text, fmt, root) {
  const title = el("h3", { class: "dyska-title", id: GIFT_TITLE_ID, text: `${text.giftTitle} (${fmt(gift.price)})` });
  const hint = el("div", { class: "dyska-hint", text: text.giftHint });
  const image = imageOf(gift);
  if (!image) return [title, hint];
  const thumb = el(
    "a",
    {
      class: "dyska-thumb",
      href: image.full,
      target: "_blank",
      rel: "noopener noreferrer",
      "aria-label": text.cardZoom,
      "aria-haspopup": shoptetModal() ? "dialog" : null,
    },
    [itemImage(image, CARD_THUMB_SIZE, "dyska-thumb-img"), zoomIcon()],
  );
  thumb.addEventListener("click", (event) => openCardImage(event, image, text.giftTitle, thumb, root));
  return [el("div", { class: "dyska-gift-head" }, [thumb, el("div", { class: "dyska-gift-text" }, [title, hint])])];
}

function buildGift(config, text, fmt, handlers, ui, root) {
  const gift = config.giftCard;
  const max = gift.allowMultiple ? MAX_CARDS : 1;
  const count = el("output", { class: "dyska-count", "aria-live": "polite", text: "0" });
  const less = el("button", { type: "button", class: "dyska-step", "aria-label": text.cardLess, text: "\u2212" });
  const more = el("button", { type: "button", class: "dyska-step", "aria-label": text.cardMore, text: "+" });
  const notes = el("div", { class: "dyska-notes" });
  let current = 0;
  // Clicks while a change is running (or at a limit) are ignored; the next render shows the real cart.
  const request = (button, wanted) => {
    if (ui.busy || isDisabled(button)) return;
    current = Math.max(0, Math.min(max, wanted));
    handlers.onCards(current);
  };
  less.addEventListener("click", () => request(less, current - 1));
  more.addEventListener("click", () => request(more, current + 1));
  const fields = [];
  const section = el("section", { class: "dyska-card dyska-gift", "aria-labelledby": GIFT_TITLE_ID }, [
    ...giftHeading(gift, text, fmt, root),
    el("div", { class: "dyska-stepper", role: "group", "aria-label": text.cardCount }, [less, count, more]),
    notes,
  ]);
  // Returns true when the focused textarea was removed, so focus is not lost with it.
  function syncFields(state) {
    let lostFocus = false;
    while (fields.length > state.cardCount) {
      const field = fields.pop();
      lostFocus = lostFocus || field.wrap.contains(document.activeElement);
      notes.removeChild(field.wrap);
    }
    while (fields.length < state.cardCount) {
      const field = buildNote(fields.length, state.cardCount, gift.maxLength, text, handlers);
      fields.push(field);
      notes.appendChild(field.wrap);
    }
    fields.forEach((field, index) => {
      field.label.textContent = text.noteLabel(index + 1, state.cardCount);
      const value = state.texts[index] || "";
      if (field.textarea.value !== value && document.activeElement !== field.textarea) {
        field.textarea.value = value;
        field.counter.textContent = `${charCount(value)} / ${gift.maxLength}`;
      }
    });
    return lostFocus;
  }
  return {
    section,
    update(state) {
      if (!state.busy) current = state.cardCount;
      count.textContent = String(state.cardCount);
      setDisabled(less, state.busy || current <= 0);
      setDisabled(more, state.busy || current >= max);
      if (syncFields(state)) (state.cardCount > 0 ? less : more).focus();
    },
  };
}

function buildOrphans(text, handlers, ui) {
  const notice = el("div", { class: "dyska-orphans", role: "status", hidden: true }, [
    el("span", { text: text.orphanNotice }),
    el("button", { type: "button", class: "dyska-link", text: text.orphanRemove, on: { click: () => !ui.busy && handlers.onRemoveOrphans() } }),
  ]);
  return { notice, update: (state) => (notice.hidden = state.orphans === 0) };
}

// Optional block heading: only the filled parts are rendered (the merchant's title and subtitle, never defaults).
const BLOCK_TITLE_ID = "dyska-block-title";

function buildHeading(text) {
  if (!text.blockTitle && !text.blockSubtitle) return null;
  return el("header", { class: "dyska-heading" }, [
    text.blockTitle ? el("h2", { class: "dyska-block-title", id: BLOCK_TITLE_ID, text: text.blockTitle }) : null,
    text.blockSubtitle ? el("div", { class: "dyska-block-subtitle", text: text.blockSubtitle }) : null,
  ]);
}

// Sets the CSS custom properties through the CSSOM. Only values that normalizeConfig validated reach this point
// (#rrggbb colours, an integer radius), and a custom property cannot carry anything else than that text anyway.
function applyAppearance(root, appearance) {
  const look = appearance || {};
  if (HEX_COLOR_RE.test(look.accentColor || "")) root.style.setProperty("--dyska-accent", look.accentColor);
  if (HEX_COLOR_RE.test(look.borderColor || "")) root.style.setProperty("--dyska-border", look.borderColor);
  if (Number.isInteger(look.borderRadius) && look.borderRadius >= RADIUS_MIN && look.borderRadius <= RADIUS_MAX) {
    root.style.setProperty("--dyska-radius", `${look.borderRadius}px`);
  }
}

// Builds the block with DOM APIs only. Texts are <div>s, not <p>s: template rules such as `#content p { margin }` would
// beat the block's own rules (see styles.js). `update(state)` reflects the cart; it never changes the cart itself.
// `destroy()` removes the block.
export function createView({ config, text, fmt, handlers }) {
  const error = el("div", { class: "dyska-error", role: "alert", hidden: true });
  const ui = { busy: false };
  const parts = [];
  if (config.tips.length > 0) parts.push(buildTip(config, text, fmt, handlers, ui));
  const services = buildServices(config, text, fmt, handlers, ui);
  if (services) parts.push(services);
  if (config.giftCard) parts.push(buildGift(config, text, fmt, handlers, ui, () => root));
  const orphans = buildOrphans(text, handlers, ui);
  // The region is named by the visible heading when the merchant filled it in, otherwise by the default label.
  const nameAttr = text.blockTitle ? { "aria-labelledby": BLOCK_TITLE_ID } : { "aria-label": text.blockLabel };
  const root = el(
    "div",
    { class: "dyska-block", [BLOCK_ATTR]: "", role: "region", ...nameAttr, hidden: true },
    [buildHeading(text), ...parts.map((part) => part.section), orphans.notice, error],
  );
  applyAppearance(root, config.appearance);
  return {
    root,
    update(state) {
      ui.busy = Boolean(state.busy);
      root.hidden = !state.visible || Boolean(state.unavailable);
      root.setAttribute("data-busy", state.busy ? "true" : "false");
      root.setAttribute("aria-busy", state.busy ? "true" : "false");
      for (const part of parts) part.update(state);
      orphans.update(state);
      error.textContent = state.error ? (state.error === "price" ? text.priceError : text.error) : "";
      error.hidden = !state.error;
    },
    destroy() {
      root.remove();
    },
  };
}
