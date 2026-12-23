import { IMAGE_HOSTS, IMAGE_SIZE_MAX, IMAGE_URL_MAX } from "./constants.js";
import { FORBIDDEN_CHAR } from "./format.js";

// Whitespace and the characters sanitised out of texts (control, format, private use ... see format.js) are never part
// of a real CDN URL (the URL parser would silently drop or encode some of them).
const hasUnsafeChar = (value) => /\s/u.test(value) || FORBIDDEN_CHAR.test(value);

// The shop file area of the Shoptet CDN: /usr/<shop host>/user/shop/<size>/<file>, e.g.
// /usr/shop.myshoptet.com/user/shop/detail/12_card.webp. The shop host is a dotted host name; the size folder and the
// file name are single non-empty segments, the file name does not start with a dot. Checked on the parsed pathname.
const LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
const FILE_CHAR = "(?:[A-Za-z0-9._~+()-]|%[0-9A-Fa-f]{2})";
const SHOP_PATH = new RegExp(`^/usr/${LABEL}(?:\\.${LABEL})+/user/shop/[A-Za-z0-9_-]+/(?!\\.)${FILE_CHAR}+$`);
// Dot segments and percent-encoded slash, backslash, dot or NUL could reach another path on a server that decodes them.
const DOUBTFUL_PATH = /\.\.|%(?:2f|5c|2e|00)/i;

const isSize = (value) => Number.isInteger(value) && value > 0 && value <= IMAGE_SIZE_MAX;

// An image URL the block may load: written as an absolute https URL ("https://" literally, so the scheme-relative
// forms the URL parser would complete, such as "https:cdn.myshoptet.com/...", are refused), host exactly
// cdn.myshoptet.com or cdn-api.myshoptet.com, no credentials, no port other than the default one (":443" is dropped by
// the parser), a path in the shop file area (SHOP_PATH), at most 2048 characters. Relative and protocol-relative URLs,
// javascript:, data:, blob: and http: are refused. Returns the normalised URL, or null.
export function cdnImageUrl(value) {
  if (typeof value !== "string" || value.length > IMAGE_URL_MAX || !/^https:\/\//i.test(value) || hasUnsafeChar(value)) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !IMAGE_HOSTS.includes(url.hostname)) return null;
  if (!SHOP_PATH.test(url.pathname) || DOUBTFUL_PATH.test(url.pathname)) return null;
  return url.href.length <= IMAGE_URL_MAX ? url.href : null;
}

// The optional image of an item: {thumb, full, width?, height?}. Anything doubtful drops the whole image (the item
// itself is still offered): both URLs must pass cdnImageUrl, width / height when present must be integers 1-4000.
// Returns a new object with the normalised URLs, or null.
export function readImage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const thumb = cdnImageUrl(raw.thumb);
  const full = cdnImageUrl(raw.full);
  if (!thumb || !full) return null;
  const image = { thumb, full };
  for (const key of ["width", "height"]) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    if (!isSize(value)) return null;
    image[key] = value;
  }
  return image;
}

// Shoptet serves an image as cuts (detail, big ...): it fits the uploaded image into the fixed frame of the cut
// (cutWidth x cutHeight, the natural size of the loaded file) without upscaling, centred, and fills the rest of the
// frame with opaque white. `image.width` / `image.height` are the size of the uploaded image. Returns the rectangle of
// the uploaded image inside the cut, in pixels of the cut, or null when a size is missing or invalid.
export function contentRect(image, cutWidth, cutHeight) {
  const { width, height } = image || {};
  if (!isSize(width) || !isSize(height) || !(cutWidth > 0) || !(cutHeight > 0)) return null;
  const scale = Math.min(1, cutWidth / width, cutHeight / height);
  const w = width * scale;
  const h = height * scale;
  return { x: (cutWidth - w) / 2, y: (cutHeight - h) / 2, width: w, height: h };
}

// Cut pixels left out next to the white frame: the frame edge falls on a whole pixel of the cut (a 260 px image in a
// 423 px frame starts at 82, not 81.5) and the browser's resampling blends a few cut pixels into one screen pixel.
const EDGE = 2;

// The part of the cut to show: contentRect without EDGE pixels on each side that borders the white frame (a side
// without frame keeps all its pixels). Null when there is nothing to crop or nothing would be left.
export function cropRect(image, cutWidth, cutHeight) {
  const rect = contentRect(image, cutWidth, cutHeight);
  if (!rect) return null;
  const x = rect.x >= 0.25 ? rect.x + EDGE : 0;
  const y = rect.y >= 0.25 ? rect.y + EDGE : 0;
  const width = cutWidth - 2 * x;
  const height = cutHeight - 2 * y;
  return (x || y) && width > 0 && height > 0 ? { x, y, width, height } : null;
}

// The largest zoom view.js applies. A very wide or tall uploaded image (800 x 100: about 6.5) would show only a
// small middle part of itself and grow its box far beyond the coin or service slot; such an image is drawn as before.
export const MAX_COVER_ZOOM = 2.5;

// The zoom that makes the uploaded image cover a square box in which the whole cut is drawn with object-fit: cover
// (centred), zoomed around its centre: min(cut sides) / min(crop sides); 1 when there is nothing to crop.
export function coverZoom(image, cutWidth, cutHeight) {
  const rect = cropRect(image, cutWidth, cutHeight);
  return rect ? Math.min(cutWidth, cutHeight) / Math.min(rect.width, rect.height) : 1;
}
