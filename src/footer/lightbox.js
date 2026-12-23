import { el, isShown, svg } from "./dom.js";
import { cropRect } from "./image.js";

const CROP_VARS = ["--dyska-fit-w", "--dyska-fit-h", "--dyska-crop-x", "--dyska-crop-y"];

// The full image is a Shoptet cut with a white frame around the uploaded image (see contentRect). Once it has loaded,
// the stylesheet (data-crop) clips the frame away (clip-path inset by --dyska-crop-x / -y) and lets the image grow by
// the frame (max size times --dyska-fit-w / -h), so the uploaded image alone fits the viewport; the frame overflows
// the overlay invisibly and clicks on it reach the backdrop. Without sizes it is drawn as before.
function cropPicture(picture, image) {
  const cutWidth = picture.naturalWidth;
  const cutHeight = picture.naturalHeight;
  const rect = image && cropRect(image, cutWidth, cutHeight);
  if (!rect) return;
  const values = [cutWidth / rect.width, cutHeight / rect.height, (rect.x / cutWidth) * 100, (rect.y / cutHeight) * 100];
  CROP_VARS.forEach((name, i) => picture.style.setProperty(name, `${values[i].toFixed(4)}${i > 1 ? "%" : ""}`));
  picture.setAttribute("data-crop", "");
}

function uncropPicture(picture) {
  for (const name of CROP_VARS) picture.style.removeProperty(name);
  picture.removeAttribute("data-crop");
}

// Locks the page scroll behind the dialog on the root element (<html>): overflow hidden, and the width of the
// scrollbar that goes away is added to its right padding, so the page does not shift sideways. Returns the function
// that undoes it: each property gets back exactly what the page had (its own inline value with its priority, or
// nothing), but only while it still holds the value set here; a change the template made in the meantime is kept.
function lockScroll() {
  const root = document.documentElement;
  const style = root.style;
  const changes = { overflow: "hidden" };
  const gap = root.clientWidth > 0 ? window.innerWidth - root.clientWidth : 0;
  if (gap > 0) {
    const padding = parseFloat(window.getComputedStyle(root).paddingRight) || 0;
    changes["padding-right"] = `${padding + gap}px`;
  }
  const saved = Object.keys(changes).map((prop) => {
    const before = { prop, value: style.getPropertyValue(prop), priority: style.getPropertyPriority(prop) };
    style.setProperty(prop, changes[prop]);
    // As the CSSOM serialises it, to recognise it on restore.
    return { ...before, set: style.getPropertyValue(prop) };
  });
  return () => {
    for (const entry of saved) {
      const untouched = style.getPropertyValue(entry.prop) === entry.set && style.getPropertyPriority(entry.prop) === "";
      if (!untouched) continue;
      if (entry.value) style.setProperty(entry.prop, entry.value, entry.priority);
      else style.removeProperty(entry.prop);
    }
  };
}

// Cross of the close button, decorative (the button is named by its aria-label); stroke and fill come from the
// stylesheet, so template rules for svg cannot fill it.
function closeIcon() {
  return svg("svg", { class: "dyska-lightbox-close-icon", viewBox: "0 0 24 24", width: 20, height: 20, "aria-hidden": "true", focusable: "false" }, [
    svg("path", { d: "M6 6l12 12M18 6L6 18" }),
  ]);
}

// The dialog element: a close button and the image. The dialog is named by the card title (aria-label); the image is
// its only content and has alt="", so a screen reader does not read the same name twice. Any click but one on the
// image (the backdrop around it, the close button) closes, unless the press started on the image (a drag from the
// image to the backdrop); so do Esc in a native modal dialog (`cancel`) and a native close the browser does by itself.
function buildDialog(label, closeLabel, onClose) {
  const closeButton = el("button", { type: "button", class: "dyska-lightbox-close", "aria-label": closeLabel }, [closeIcon()]);
  const picture = el("img", { class: "dyska-lightbox-img", alt: "", decoding: "async", referrerpolicy: "no-referrer" });
  const node = el("dialog", { class: "dyska-lightbox", "aria-label": label }, [closeButton, picture]);
  const native = typeof node.showModal === "function";
  if (!native) {
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
  }
  let pressedOnImage = false;
  node.addEventListener("pointerdown", (event) => {
    pressedOnImage = event.target === picture;
  });
  node.addEventListener("click", (event) => {
    const fromImage = pressedOnImage;
    pressedOnImage = false;
    if (event.target !== picture && !fromImage) onClose();
  });
  node.addEventListener("cancel", (event) => {
    event.preventDefault();
    onClose();
  });
  // Browsers fire `close` asynchronously after close(). By then the dialog may be open again (closed and reopened
  // quickly): such a late event must not close it.
  node.addEventListener("close", () => {
    if (!node.hasAttribute("open")) onClose();
  });
  return { node, picture, closeButton, native };
}

function showDialog(dialog) {
  if (!dialog.node.isConnected) document.body.appendChild(dialog.node);
  if (dialog.native) {
    try {
      dialog.node.showModal();
      return;
    } catch {
      // not allowed in this state: fall back to the open attribute
    }
  }
  dialog.node.setAttribute("open", "");
}

// The enlarged gift card image in a modal dialog. A native <dialog> opened with showModal() where the browser has it
// (top layer, the page behind is inert); otherwise the same element with role="dialog" aria-modal="true" and the open
// attribute, drawn as a fixed full-screen backdrop by the stylesheet. Both paths handle Esc, a click outside the
// image, the focus trap, the focus return and the page scroll lock the same way, here.
// The element is created on the first open, appended to <body> (outside any transformed or clipped template
// container), reused for every later open and removed by destroy(). `decorate(node)` applies the merchant look.
// On close the focus returns to the control that opened the dialog; when that control is gone or no longer rendered,
// `focusFallback()` is called instead (the block moves the focus to itself), so the focus does not fall to <body>.
export function createLightbox({ label, closeLabel, decorate, focusFallback }) {
  let dialog = null;
  let active = false;
  let opener = null;
  let unlockScroll = null;
  let shown = null;

  // The close button is the only focusable element, so Tab and Shift+Tab keep the focus on it.
  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      event.preventDefault();
      dialog.closeButton.focus();
    }
  }

  // Focus that lands outside the dialog while it is open (fallback path, programmatic focus) is sent back.
  function onFocus(event) {
    if (!dialog.node.contains(event.target)) dialog.closeButton.focus();
  }

  // `image` is a validated item image (see readImage), `from` the control that opened it (focus returns there).
  function open(image, from) {
    if (active) return;
    if (!dialog) {
      dialog = buildDialog(label, closeLabel, () => close());
      if (decorate) decorate(dialog.node);
      const { picture } = dialog;
      picture.addEventListener("load", () => {
        cropPicture(picture, shown);
        picture.removeAttribute("data-pending");
      });
      picture.addEventListener("error", () => picture.removeAttribute("data-pending"));
    }
    // The size of the uploaded image as attributes (the browser's aspect ratio hint until the cut has loaded). The
    // dialog is a fixed overlay, so nothing on the page moves while the image loads; referrerpolicy is already set
    // before src. A different image drops the crop of the previous one; with sizes it is hidden (data-pending) until
    // its load has decided the crop, so the white frame never flashes, and shown as before after an error. A file that
    // is already loaded under the same URL is cropped at once (the browser need not fire load again).
    const { picture } = dialog;
    for (const key of ["width", "height"]) {
      if (image[key]) picture.setAttribute(key, String(image[key]));
      else picture.removeAttribute(key);
    }
    if (shown !== image) {
      uncropPicture(picture);
      picture.removeAttribute("data-pending");
      if (picture.getAttribute("src") === image.full && picture.complete && picture.naturalWidth > 0) cropPicture(picture, image);
      else if (image.width && image.height) picture.setAttribute("data-pending", "");
    }
    shown = image;
    picture.setAttribute("src", image.full);
    active = true;
    opener = from || null;
    unlockScroll = lockScroll();
    showDialog(dialog);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus, true);
    dialog.closeButton.focus();
  }

  function close() {
    if (!active) return;
    active = false;
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("focusin", onFocus, true);
    if (dialog.native && dialog.node.open) dialog.node.close();
    dialog.node.removeAttribute("open");
    unlockScroll();
    const target = opener;
    opener = null;
    if (isShown(target)) target.focus();
    else if (focusFallback) focusFallback();
  }

  return {
    open,
    close,
    isOpen: () => active,
    destroy() {
      close();
      if (dialog) dialog.node.remove();
      dialog = null;
      shown = null;
    },
  };
}
