// Tiny DOM builder. Text always goes through textContent, never through HTML parsing.
export function el(tag, props, children) {
  const node = document.createElement(tag);
  const options = props || {};
  for (const key of Object.keys(options)) {
    const value = options[key];
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "on") {
      for (const type of Object.keys(value)) node.addEventListener(type, value[type]);
    } else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children || []) {
    if (child) node.appendChild(child);
  }
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";

// The same for SVG (icons): createElementNS and setAttribute only, so no markup is ever parsed.
export function svg(tag, attrs, children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const key of Object.keys(attrs || {})) node.setAttribute(key, String(attrs[key]));
  for (const child of children || []) node.appendChild(child);
  return node;
}

// True when the element is in the document and rendered (not display:none itself or through an ancestor, not hidden).
// offsetParent is also null for position:fixed elements: do not use this for those.
export const isShown = (node) => Boolean(node) && node.isConnected && node.offsetParent !== null;
