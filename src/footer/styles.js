import { STYLE_ATTR } from "./constants.js";

// Coin grid. A coin is at least COIN_MIN px wide; COIN_GAP is the gap between coins. The generic rule is auto-fit: as many
// COIN_MIN columns as fit, which never overflows but can leave one coin alone on the last row (4 coins at 268-359 px: 3 + 1).
// view.js sets data-count (the number of coins) on .dyska-coins, and a rule per count up to COIN_COUNT_MAX picks the
// first column count from coinColumns(n) whose coins fit at COIN_MIN (4 coins: 4 in a row, otherwise 2 x 2). Below the
// narrowest of them, and for other counts, the generic rule applies. min-width keeps one coin wide in a shrink-to-fit
// container, where the percentage min track of the per-count rules counts as auto.
const COIN_MIN = 84;
const COIN_GAP = 8;
export const COIN_COUNT_MAX = 8;

// Column counts for n coins, widest first: all in one row, then the even splits into 2, 3 ... rows (ceil(n / rows)
// columns), leaving out any count that puts a single coin on the last row (7 coins: 7, 4; 8 coins: 8, 4, 3, 2).
export function coinColumns(n) {
  const list = [];
  for (let rows = 1; rows <= n; rows += 1) {
    const cols = Math.ceil(n / rows);
    if (cols >= 2 && !list.includes(cols) && n % cols !== 1) list.push(cols);
  }
  return list;
}

// The column counts that need a rule: the narrowest ones are left out while the generic rule gives the same count in
// their width range (c when c + 1 columns is the next wider count), and a lone count n is what the generic rule gives too.
function coinSteps(n) {
  const steps = coinColumns(n);
  while (steps.length === 1 || (steps.length > 1 && steps[steps.length - 2] === steps[steps.length - 1] + 1)) steps.pop();
  return steps;
}

// The min track size of repeat(auto-fit, minmax(<track>, 1fr)) for n coins, or null when the generic rule is enough.
// For each column count c it is a step function of the container width (100%): clamp(<width of c columns>, (<width c
// coins need> - 100%) * 99999, <narrower step>) is the c-column width when c coins fit (the middle value is then negative)
// and the narrower step otherwise (the middle value is then huge: 1/64 px short of the need is already ~1500 px). The
// c-column width is 0.5 px under the exact width, so rounding never drops a column; the 1fr maximum fills it again.
export function coinTrack(n) {
  const steps = coinSteps(n);
  if (steps.length === 0) return null;
  let track = `${COIN_MIN}px`;
  for (const cols of steps.reverse()) {
    const gaps = (cols - 1) * COIN_GAP;
    track = `clamp((100% - ${gaps}px) / ${cols} - .5px,(${cols * COIN_MIN + gaps}px - 100%) * 99999,${track})`;
  }
  return track;
}

const coinRules = Array.from({ length: COIN_COUNT_MAX }, (_, i) => [i + 1, coinTrack(i + 1)])
  .filter(([, track]) => track)
  .map(([n, track]) => `.dyska-block .dyska-coins[data-count="${n}"]{grid-template-columns:repeat(auto-fit,minmax(${track},1fr))}`)
  .join("\n");

// Neutral styling that inherits font and colours from the template (currentColor, inherit). Every colour can be
// overridden with CSS variables on .dyska-block (--dyska-accent, --dyska-border, --dyska-surface, --dyska-radius).
// Borders and highlights are semi-transparent so the block works on light and dark templates alike.
// Item images have fixed sizes (also as width/height attributes), so nothing moves while they load. Their rules use
// img.class selectors and spell out every box property a template rule for img commonly sets; only width and height of
// the three item images are !important, because a template img rule (e.g. width/height:auto on an id selector) would
// push the image out of its fixed slot (the round coin, the 92 px thumbnail box, the 40 px service column).
// Text: the block has its own type scale (font-size max(1em, 14px) on the root, relative sizes inside), so a template
// with a small base size (12 px) does not shrink it; text-transform and letter-spacing are reset on the root and inherited.
// Template rules with an id selector (#content p, #content h3, #content label) beat the block's class rules, so the
// texts are <div>s, not <p>s, and the block's own headings (h2, h3) and labels (service rows, note labels) get
// margin:0, text-transform:none and letter-spacing:normal as !important; their other properties are not !important.
// Item images are Shoptet cuts with a white frame around the uploaded image: once loaded, view.js marks them data-crop
// and sets the zoom variable, and the rules below show only the uploaded image (see contentRect).
// The zoom is the `scale` property, so it composes with the thumbnail hover transform. `scale` grows the image's
// painted box, which would count as overflow (page scroll), so every zoomed image has a clipping parent: the coin
// button (overflow:clip, hidden as fallback; the coin image also clips itself to a circle with clip-path in its own,
// unscaled coordinates, hence the division by the zoom), the service image wrapper (rounded) and the thumbnail link.
// The parents clip only their content, never their own focus outline. data-pending hides an image with known sizes
// until its load has decided the crop (its box keeps its size). The item images have transition:none, so a
// template rule such as img{transition:all} cannot animate the zoom.
// SVG icons get fill and stroke here, not as attributes, so template rules for svg / path cannot fill them.
// The card thumbnail is a link (<a>): it resets text-decoration as well. The enlarged card image is shown by Shoptet's
// own modal (colorbox) with the storefront's styles, so the block has no rules for it.
export const CSS_TEXT = `
.dyska-block{--dyska-accent:currentColor;--dyska-border:rgba(128,128,128,.45);--dyska-surface:rgba(128,128,128,.12);--dyska-radius:8px;box-sizing:border-box;display:grid;gap:16px;margin:24px 0;font:inherit;font-size:max(1em,14px);color:inherit;text-align:left;text-transform:none;letter-spacing:normal}
.dyska-block *,.dyska-block *::before,.dyska-block *::after{box-sizing:border-box}
.dyska-block[hidden],.dyska-block [hidden]{display:none !important}
.dyska-block .dyska-heading{display:grid;gap:4px}
.dyska-block h2.dyska-block-title,.dyska-block h3.dyska-title,.dyska-block label.dyska-service,.dyska-block .dyska-note label{margin:0 !important;text-transform:none !important;letter-spacing:normal !important}
.dyska-block .dyska-block-title{font:inherit;font-size:1.3em;font-weight:700;line-height:1.25;color:inherit}
.dyska-block .dyska-block-subtitle{margin:0;opacity:.8}
.dyska-block .dyska-card{border:1px solid var(--dyska-border);border-radius:var(--dyska-radius);padding:16px;display:grid;gap:12px}
.dyska-block .dyska-title{font:inherit;font-size:1.15em;font-weight:700;line-height:1.25;color:inherit}
.dyska-block .dyska-hint{margin:0;opacity:.8;font-size:.95em}
.dyska-block .dyska-coins{display:grid;grid-template-columns:repeat(auto-fit,minmax(${COIN_MIN}px,1fr));gap:${COIN_GAP}px;min-width:${COIN_MIN}px}
${coinRules}
.dyska-block .dyska-coin,.dyska-block .dyska-step,.dyska-block .dyska-link{appearance:none;font:inherit;color:inherit;text-transform:none;letter-spacing:normal;box-shadow:none;margin:0;cursor:pointer;background:transparent}
.dyska-block .dyska-coin{min-height:48px;padding:8px 12px;border:2px solid var(--dyska-border);border-radius:var(--dyska-radius);font-weight:600;transition:background-color .15s,border-color .15s}
.dyska-block .dyska-coin:hover{background:var(--dyska-surface)}
.dyska-block .dyska-coin[aria-pressed="true"]{border-color:var(--dyska-accent);background:var(--dyska-surface);box-shadow:inset 0 0 0 1px var(--dyska-accent)}
.dyska-block .dyska-coin[aria-pressed="true"]::before{content:"\\2713\\00a0"}
.dyska-block .dyska-coin--image{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:8px;overflow:hidden;overflow:clip}
.dyska-block img.dyska-coin-img{display:block;flex:none;width:58px !important;height:58px !important;min-width:0;max-width:none;min-height:0;max-height:none;margin:0;padding:0;border:0;border-radius:50%;object-fit:cover;transition:none}
.dyska-block .dyska-coin--image[aria-pressed="true"]::before{content:none}
.dyska-block .dyska-coin--image[aria-pressed="true"] .dyska-coin-label::before{content:"\\2713\\00a0"}
.dyska-block .dyska-coin--image[aria-pressed="true"]::after{content:"\\2665";content:"\\2665" / "";position:absolute;top:4px;right:6px;color:var(--dyska-accent);font-size:.9em;line-height:1}
.dyska-block .dyska-thanks{margin:0;min-height:1.2em;font-weight:600}
.dyska-block .dyska-service{font:inherit;display:grid;grid-template-columns:auto 1fr auto;gap:4px 12px;align-items:center;min-height:44px;padding:8px 0;cursor:pointer}
.dyska-block .dyska-service input{position:static;appearance:auto;-webkit-appearance:checkbox;opacity:1;clip:auto;transform:none;width:20px;height:20px;margin:0;accent-color:var(--dyska-accent)}
.dyska-block .dyska-service-name{font-weight:600}
.dyska-block .dyska-service-hint{grid-column:2;opacity:.8;font-size:.9em}
.dyska-block .dyska-service--image{grid-template-columns:auto 40px 1fr auto}
.dyska-block .dyska-service--image .dyska-service-hint{grid-column:3}
.dyska-block .dyska-service-media{display:block;grid-row:span 2;width:40px;height:40px;margin:0;padding:0;overflow:hidden;overflow:clip;border-radius:calc(var(--dyska-radius) / 2)}
.dyska-block img.dyska-service-img{display:block;width:40px !important;height:40px !important;min-width:0;max-width:none;min-height:0;max-height:none;margin:0;padding:0;border:0;border-radius:calc(var(--dyska-radius) / 2);object-fit:cover;transition:none}
.dyska-block .dyska-price{white-space:nowrap;font-weight:600}
.dyska-block .dyska-gift-head{display:grid;grid-template-columns:92px 1fr;gap:12px;align-items:center}
.dyska-block .dyska-gift-text{display:grid;gap:6px;min-width:0}
.dyska-block .dyska-thumb{position:relative;display:block;width:92px;height:92px;margin:0;padding:0;overflow:hidden;font:inherit;color:inherit;text-decoration:none;background:transparent;border:1px solid var(--dyska-border);border-radius:var(--dyska-radius);box-shadow:none;cursor:zoom-in}
.dyska-block img.dyska-thumb-img{display:block;width:100% !important;height:100% !important;min-width:0;max-width:none;min-height:0;max-height:none;margin:0;padding:0;border:0;object-fit:cover;transition:transform .2s}
.dyska-block .dyska-thumb:hover img.dyska-thumb-img{transform:scale(1.05)}
.dyska-block img[data-pending]{visibility:hidden}
.dyska-block img[data-crop]{scale:var(--dyska-zoom)}
.dyska-block img.dyska-coin-img[data-crop]{clip-path:circle(calc(50% / var(--dyska-zoom)))}
.dyska-block .dyska-thumb-icon{position:absolute;right:4px;bottom:4px;display:block;width:24px;height:24px;padding:4px;border-radius:50%;background:rgba(0,0,0,.6);color:#fff}
.dyska-block .dyska-thumb-icon,.dyska-block .dyska-thumb-icon *{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
.dyska-block .dyska-stepper{display:flex;align-items:center;gap:12px}
.dyska-block .dyska-step{width:44px;height:44px;border:2px solid var(--dyska-border);border-radius:var(--dyska-radius);font-size:1.3em;line-height:1}
.dyska-block .dyska-step:hover:not([aria-disabled="true"]){background:var(--dyska-surface)}
.dyska-block .dyska-step[aria-disabled="true"],.dyska-block .dyska-coin[aria-disabled="true"],.dyska-block .dyska-service input[aria-disabled="true"]{cursor:not-allowed}
.dyska-block .dyska-step[aria-disabled="true"]{opacity:.4}
.dyska-block .dyska-count{min-width:2ch;text-align:center;font-weight:700}
.dyska-block .dyska-note{display:grid;gap:4px}
.dyska-block .dyska-note label{font:inherit;font-weight:600}
.dyska-block .dyska-note textarea{display:block;width:100%;min-height:84px;padding:8px 10px;font:inherit;color:inherit;background:transparent;border:1px solid var(--dyska-border);border-radius:var(--dyska-radius);resize:vertical}
.dyska-block .dyska-counter{justify-self:end;font-size:.85em;opacity:.8}
.dyska-block .dyska-error{margin:0;font-weight:600}
.dyska-block .dyska-orphans{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.dyska-block .dyska-link{padding:4px 0;border:0;text-decoration:underline}
.dyska-block[data-busy="true"] .dyska-card{opacity:.7}
.dyska-block :focus-visible{outline:2px solid var(--dyska-accent);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.dyska-block .dyska-coin{transition:none}.dyska-block img.dyska-thumb-img{transition:none}.dyska-block .dyska-thumb:hover img.dyska-thumb-img{transform:none}}
@media (max-width:479px){.dyska-block .dyska-card{padding:12px}.dyska-block .dyska-service{grid-template-columns:auto 1fr}.dyska-block .dyska-service .dyska-price{grid-column:2}.dyska-block .dyska-service--image{grid-template-columns:auto 40px 1fr}.dyska-block .dyska-service--image .dyska-price{grid-column:3}}
`;

// Adds the stylesheet once. The style element is created with textContent only.
export function injectStyles() {
  if (document.head.querySelector(`style[${STYLE_ATTR}]`)) return;
  const style = document.createElement("style");
  style.setAttribute(STYLE_ATTR, "");
  style.textContent = CSS_TEXT;
  document.head.appendChild(style);
}
