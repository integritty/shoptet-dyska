# shoptet-dyska

Cart block of the **Dýška** add-on for Shoptet: a tip ("dýško"), two optional services (parcel protection, priority
shipping) and a gift card with a dedication text. It is plain browser JavaScript, built for the
[Shoptet Addon Repository](https://addon-repository-github-app.vercel.app/). The backend (installation, carrier
products, orders, statistics, administration) lives in a separate repository; this one only contains the block.

## Structure

```
src/footer/   block sources (flat ES modules, entry: index.js); bundled into dist/scripts.footer.min.js
assets/       static files copied by the Addon Repository (currently empty; item images come from the Shoptet CDN, see "Item images")
test/         vitest + jsdom tests
build.mjs     esbuild bundle (IIFE, ES2020, minified, no obfuscation)
package-lock.json   npm lockfile, required by the Shoptet build (see below)
```

`dist/` is not committed; the Shoptet Addon Repository runs `npm ci && npm run build -- --env production` (Node 24) and
publishes the result, so **`package-lock.json` must be committed and in sync with `package.json`** (`npm i --package-lock-only`
after every dependency change). There is deliberately no `pnpm-lock.yaml`: two lockfiles would drift apart.
Source files are `.js` only (the Shoptet linter reads nothing else), comments are in English.

| Module | Role |
| --- | --- |
| `init.js` | idempotent start (marker attribute on `<html>`), page detection, event wiring |
| `shoptet.js` | data layer access, page detection, Shoptet's own modal (`shoptet.modal`) |
| `config.js`, `api.js` | public config and notes requests: timeout, `response.ok`, never throws |
| `block.js`, `actions.js`, `cart-steps.js`, `cart-ops.js` | serialised cart changes through `shoptet.cartShared`, data layer as the source of truth, price check, rollback |
| `view.js`, `styles.js`, `dom.js`, `i18n.js` | DOM built with `createElement`/`textContent`, CSS injected as a `<style>` element, CS/SK texts |
| `image.js` | item image validation (Shoptet CDN only), where the uploaded image lies in a Shoptet cut (white-frame crop) |
| `notes.js` | gift texts: sessionStorage state, debounced and serialised `PUT`/`DELETE` |
| `checkout.js` | step 2 of the order: writes the gift fragment into `textarea#remark` |
| `format.js` | price formatting (`Intl.NumberFormat`), text sanitising, `#remark` format shared with the backend |
| `currency.js` | currency and language gate, conversion of base-currency prices for Multishop stores, price check rule |

## Development

```bash
nvm use            # Node 24 (see .nvmrc); the Addon Repository builds with Node 24.15+
npm ci
npm run lint       # ESLint with the Addon Repository rules (zero warnings allowed)
npm test           # vitest + jsdom
npm run build                          # dist/scripts.footer.min.js against the development backend
npm run build -- --env production      # the same against the production backend (what Shoptet runs)
```

The backend origin is a build-time constant chosen by `build.mjs`: `--env production` gives
`https://shoptet-dyska.integritty.dev`, `--env development` (or no `--env`) gives `https://dev-shoptet-dyska.integritty.dev` (the
default in `src/footer/api-base.js`, which `build.mjs` overrides); any other `--env` value fails the build. The Addon Repository runs the build without any environment
variables, which is why the production origin follows from `--env production` alone. `DYSKA_API_BASE` overrides the origin
in both cases (https only); `DYSKA_OUT_FILE` redirects the output (the build test uses it, so `dist/` is never overwritten by tests).

### Linter rules (what the Addon Repository reviewer rejects)

`no-console`, no `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`, `no-eval`/`no-implied-eval`/`no-new-func`,
`eqeqeq`, `max-depth` 4, no globals (no `window.x = …`; only the browser and Shoptet's `shoptet`, `dataLayer`,
`getShoptetDataLayer` are read), English comments, `response.ok` checks, data via `getShoptetDataLayer()` with a
`dataLayer` fallback, init also on `ShoptetDOMContentLoaded`, no inline scripts. `test/lint.test.js` and
`test/forbidden.test.js` check these rules too.

## How it works

- **Where it runs:** the footer script runs on every page. It acts only on `/kosik/` (block), `/objednavka/krok-2/`
  (remark hook) and the thank-you page (clears the stored gift). `/objednavka/krok-1/` is detected but not used.
- **Shop identity:** `getShoptetDataLayer('projectId')`; when the data layer does not exist yet at start, it is read again on
  every Shoptet event (`ShoptetDOMContentLoaded` ...). Currency, language and the Multishop sales channel come from the data
  layer; the block is shown only in a `cs`/`sk` store whose currency is the base currency or one the backend sends an exchange
  rate for (see "Multishop"; an older backend without `baseCurrency`: the one it names in `currency`, without it CZK in a Czech
  shop, EUR in a Slovak one).
- **Config:** `GET {API}/api/v1/public/config?eshopId=…&channel=…&lang=…`, 8 s timeout (it covers reading the body too). Any failure or
  `{"active":false}` means the block is simply not shown. Only carriers the backend reports as ready are offered, and their
  codes are not trusted: a code must match `^DYSKA-(TIP-\d{1,7}|PROTECTION|PRIORITY|CARD)$`, a tip needs
  `code === "DYSKA-TIP-" + amount`, services and the card need exactly their own code, codes must be unique; anything else is
  dropped (that item is not offered). Prices are integers in minor units (`priceUnit: "minor"`), formatted with `Intl.NumberFormat`.
- **Texts:** the block is available in Czech and Slovak only (`i18n.js`; the language comes from the data layer, then `<html lang>`,
  otherwise Czech). A store in any other language does not show the block and sends no request (a Multishop project may have
  e.g. an English store). Other languages are not supported on purpose: the add-on is sold for CZ and SK shops.
- **Cart:** the cart in the data layer is the single source of truth, nothing is cached. A change calls
  `shoptet.cartShared.addToCart({productCode, amount}, true)` / `removeFromCart({itemId, priceId, amount})` and resolves only
  when the data layer shows the result; a rejected promise or an answer body with `code >= 400` (Shoptet answers HTTP 200 with
  `{code: 500}` on failure) ends the wait at once instead of after the 8 s timeout. Changes run one after another; cart events
  that arrive meanwhile are ignored and one re-render follows (no loops); clicks while a change runs are ignored (the controls
  carry `aria-disabled`, never `disabled`, so keyboard focus is kept). Switching a coin adds the new one first and removes the old one
  only afterwards (a failed add leaves the old tip, a failed removal takes the new one out again), so there is at most one tip.
  Cards are one line whose quantity is the number of cards. Quantities the block cannot show (a tip or service with quantity > 1,
  two tip lines, more cards than allowed) are normalised once automatically (quantity 1, cards within the limit); if that fails
  the error stays and nothing is retried in a loop. Cart lines of carriers that are no longer offered get a notice with a remove button.
  After an added item every cart line of that code is checked against the announced price; a difference removes **every
  line of that carrier code** (not just the added item: adding a card to a card line with two cards removes the whole line,
  all three cards, and the previous quantity is not put back) and shows an error. The data layer carries unit prices
  (verified at quantities 1 and 2): `priceWithoutDiscount` before discounts and `priceWithVat` after them; without a
  discount both are equal. The price **before discounts** is compared, so a coupon or a discount rule that also lowers the
  carriers does not undo the change; a line without `priceWithoutDiscount`, or with a value of 0 or less, falls back to
  `priceWithVat` (then a discounted carrier is removed as a wrong price), and a line with neither cannot be checked and is
  accepted. In the base currency the price must match exactly, in another currency (Multishop) within one minor unit of
  the converted price.
  After any successful change (even when a later step failed) `shoptet.cart.getCartContent(true)` redraws the cart table (page
  reload if that function does not exist).
- **Gift text:** one textarea per card, limited to the config `maxLength` in code points (no `maxlength` attribute, which would count
  UTF-16 units; the input handler cuts the text and the counter shows code points). Typing is debounced (700 ms) into
  `PUT /api/v1/public/notes` with the known `ref`; the server answers with the ref to keep, which is a new one when it did not know
  the sent one (expired or used). An empty text or a removed card sends `DELETE`. State is kept in `sessionStorage` under
  `dyska:gift` (`ref`, texts, card code, max length, `synced`, `written`); without storage it works in memory only.
  Errors: `429` is retried after `Retry-After` (30 s when absent, at most 120 s); the third `429` with `reason: "capacity"` in a row
  stops all sending until the page is loaded again; `400` is not retried for the same text;
  `404` (`unavailable`: add-on or gift card switched off) hides the block and stops all requests; other failures leave the state
  "not synced". When the page is left (`pagehide`), a pending or running request is sent with `keepalive`, also as the follow-up
  of a request that was already in flight.
- **Step 2:** `shoptet.custom.postSuccessfulValidation` is wrapped (chained, never replaced; re-wrapped if another script
  replaces it) and a `submit` listener is added as a backup. Both write the same, idempotent fragment into `#remark`
  (and open the note field via `#add-note`):

  ```
  <customer text>
  Věnování: <text>                              one card
  Věnování 1: <text 1>\nVěnování 2: <text 2>     several cards (Slovak shops: "Venovanie")
  [dyska:<ref>]                                 marker, last line
  ```

  The format is produced by `formatGiftRemark` (same as `apps/api/src/orders/order-gift.ts` in the backend; the samples in
  `test/format.test.js` are copied from its tests). Only our own fragment is replaced: the marker line plus the gift lines
  directly above it (a single line, or a numbered run counting down to 1), so a customer line such as "Věnování: pro babičku"
  stays. Text the customer typed is kept and, if the remark has a length limit (UTF-16 units, cut on code point boundaries), shortened
  first so the marker survives. Texts are sanitised like the backend validator (whitespace collapsed, control/bidi characters
  removed, `[dyska:` never sent). Forbidden characters: control, lone surrogates, private use, line/paragraph separators
  (U+2028/2029), U+180E, U+034F and every other format character (`\p{Cf}`, including U+FFF9-FFFB and tag characters), except
  a ZWJ between two emoji and the tags of a flag sequence; the backend applies the same rule.
- **Unsynced text:** when the stored state is not synced (a request failed or the page was left before it finished), step 2 first
  tries to send the text again (once per page, `429` waits for `Retry-After`) and writes the fragment **without the marker** (visible
  text only) at the **start** of the remark (the backend fallback only reads a remark that begins with the gift label), even when an old ref is stored, because that ref may point at stale text. The unmarked fragment is remembered
  (`written`) so that coming back to step 2 (Shoptet restores `#remark`) replaces it instead of duplicating it; the first write after
  a successful retry uses the ref the server returned. When the cart cannot be read in step 2, text is written only if it is synced and has a ref; otherwise nothing is written. The hook is wrapped at most a few times and does its work once even if a
  foreign script wraps it again.

## Appearance and texts

The merchant can change colours, the corner radius and the texts in the administration of the add-on (tab "Vzhled a texty").
The backend sends them in the public config as two optional objects with **filled values only** (never `null`); an older
backend sends none of them and the block then looks exactly as before. Like everything else from the backend, they are
**validated again** in `config.js` (`normalizeConfig`):

| Field | Rule | Effect |
| --- | --- | --- |
| `appearance.accentColor` | `^#[0-9a-fA-F]{6}$` | `--dyska-accent` on the block root (selected coin, checkbox, focus ring); default `currentColor` of the template |
| `appearance.borderColor` | same | `--dyska-border`; default a neutral semi-transparent grey |
| `appearance.borderRadius` | integer 0-24 | `--dyska-radius` in px; default 8 |
| `texts.<key>` | whitelisted key, string, sanitised like a gift text (control/format characters and `[dyska:` removed), non-empty, within the limit, otherwise dropped (not cut) | overrides the default text for the shop language |

Variables are set with `style.setProperty` on the root only for validated values; the text goes through `textContent`
only. Text keys and limits (code points): `blockTitle` 120, `blockSubtitle` 240, `tipTitle` 120, `tipHint` 300, `tipThanks` 80,
`servicesTitle` 120, `parcelProtectionName` 80, `parcelProtectionHint` 200, `priorityShippingName` 80,
`priorityShippingHint` 200, `giftTitle` 120 (the card price is appended in brackets), `giftHint` 300, `giftPlaceholder` 120
(the placeholder of the dedication field). `blockTitle` / `blockSubtitle` are rendered as a heading (`h2.dyska-block-title`,
`div.dyska-block-subtitle`) above the cards only when filled. There is one set of texts per shop (the merchant writes in the
shop language); texts that are not set keep the Czech / Slovak defaults from `i18n.js` (`textsFor(language, overrides)`).
The administration keeps a copy of the defaults (placeholders and preview) in `apps/admin/src/block-defaults.ts` of the
backend repository: change both together.

## Item images

Each carrier may carry an optional image, set by the merchant in the administration and uploaded by the backend to the
Shoptet CDN. **The block loads images only from the Shoptet CDN** (Shoptet guideline: every storefront asset of an add-on
comes from its CDN); it never loads anything from another host, including the add-on backend.

Contract (public config, all optional; an older backend sends none and the block looks exactly as before, same DOM):
`carriers.tips[i].image`, `carriers.parcelProtection.image`, `carriers.priorityShipping.image`, `carriers.giftCard.image`
= `{ "thumb": "<https url>", "full": "<https url>", "width": 800, "height": 600 }`. Validated in `normalizeConfig`
(`readImage` in `image.js`) and once more right before rendering; anything doubtful drops the **image only**, the item is
still offered:

- `thumb` and `full` are both required strings of at most 2048 characters (before and after normalisation), without
  whitespace or any character the text sanitiser removes (`FORBIDDEN_CHAR` in `format.js`: control, format (Cf, e.g.
  zero-width and bidi characters), private use, line / paragraph separators ...).
- The string must start with `https://` (any case) and parse with `new URL` without a base. So relative (`/usr/...`,
  `a.png`) and protocol-relative (`//cdn.myshoptet.com/...`) URLs are refused, and so are the scheme-relative forms the
  URL parser would otherwise complete to an absolute URL (`https:cdn.myshoptet.com/...`, `https:/cdn...`, `https:\\cdn...`).
- Host exactly `cdn.myshoptet.com` or `cdn-api.myshoptet.com` (compared after the parser lowercases it). Any other host is
  refused, including the storefront itself and every other `*.myshoptet.com` host. No user name or password.
- Port: none other than the default. An explicit `:443` is the default https port; the URL parser drops it, so it is
  accepted and does not appear in the normalised URL. Any other port (`:8443`, `:80` ...) is refused.
- Path (the parsed, percent-encoded pathname): exactly `/usr/<shop host>/user/shop/<size>/<file>`, the layout the
  storefront serves product images from (e.g. `/usr/shop.myshoptet.com/user/shop/detail/12_card.webp`). `<shop host>`
  is a dotted host name, `<size>` one segment of letters, digits, `_` and `-`, `<file>` one segment that does not start
  with a dot. Empty segments, `..` anywhere, and percent-encoded `/`, `\`, `.` or NUL (`%2F`, `%5C`, `%2E`, `%00`) are
  refused; dot segments (`/../`, `/%2e%2e/`) are resolved by the parser first and the result then no longer matches.
  Other areas of the CDN (`/prj/...`, `/addons/...`, `/usr/<host>/user/documents/...`) are refused. A query string is
  kept (cache busting). The normalised URL (`url.href`) is used. `javascript:`, `data:`, `blob:` and `http:` are refused.
- `width` / `height` (the size of the **uploaded** image, e.g. 260 x 260 for the default coins) are optional: absent or
  `null`, or an integer 1-4000; any other value drops the image. They are what the white frame of the cuts is cropped
  by (below). Other fields are ignored.

**White frame of the cuts.** `thumb` is the `detail` cut and `full` the `big` cut. Shoptet makes a cut by fitting the
uploaded image into a fixed 4:3 frame (detail 423 x 318, big 1024 x 768) without upscaling, centred, and fills the rest
of the frame with opaque white (only the uploaded image keeps its transparency); measured on the detail cut of a 260 x 260
coin: white up to x 81 / y 28, the coin at x 82-341, y 29-288. On a dark template that white showed as a ring around the
round coins. The block therefore shows only the uploaded image: once an image has loaded, `contentRect` (`image.js`)
computes where the uploaded image lies in the cut from `width` / `height` and the loaded file's natural size (scale
`min(1, cut / source)` per side, centred; cut sizes are not hard-coded), `cropRect` leaves out 2 more cut pixels on every
side that borders the frame (whole-pixel placement, resampling), and the image gets `data-crop` plus CSS variables:

- coin, service and thumbnail images: `--dyska-zoom` (`coverZoom`), applied with the `scale` property around the centre,
  so the uploaded image alone covers the unchanged square box. A zoom above `MAX_COVER_ZOOM` (2.5; a very wide or tall
  uploaded image, e.g. 800 x 100 would need about 6.5) is not applied and the image is drawn as before. `scale` does not
  change the layout box, but the enlarged painted box would count as overflow (a horizontal page scroll on a narrow
  screen), so every zoomed image sits in a clipping parent: the coin button (`overflow: clip`, `hidden` as fallback; the
  coin image also clips itself to a circle with `clip-path`), a `<span class="dyska-service-media">` around the service
  image (rounded, `overflow: clip`; the service row itself is not clipped) and the thumbnail link (`overflow: hidden`).
  A parent's overflow clips its content, not its own focus outline. The box sizes stay fixed, so the layout does not move;
  the only DOM change is the service image wrapper. The coin and service images have `transition: none`, so a template
  rule such as `img { transition: all }` cannot animate the zoom.
- enlarged card image: **not cropped**. It is shown by Shoptet's own modal (colorbox, see "Gift card" below), which
  displays the `big` cut as it is, so the uploaded image appears with Shoptet's white frame around it (letterboxed in
  white on every side where its aspect ratio differs from 4:3, or where it is smaller than 1024 x 768). This is known
  and accepted: the modal is the storefront's, the block does not style it.

With `width` / `height` known, an image is hidden (`data-pending`, `visibility: hidden`; its box keeps its size, so
nothing moves) until its `load` event has set the crop or decided against it, so the white frame never flashes before
the crop. After an `error` it is shown as before. Without
`width` / `height`, when the natural size is unknown, when the cut has no frame (the uploaded image has the cut's aspect
ratio) or when the zoom would exceed the cap, the loaded image is drawn as before (whole cut, `object-fit`). Browsers
without the `scale` property (Chrome < 104, Safari < 14.1, Firefox < 72) draw the coin image smaller within its box but
without the white ring, and the service image and the card thumbnail as before.

Rendering (images are `<img>` built with `createElement`/`setAttribute`, `referrerpolicy="no-referrer"`, `decoding="async"`;
coin, service and thumbnail images have fixed width/height attributes and CSS sizes, so the block layout does not move
while they load):

- **Coins:** a 58 px round image above the amount, `alt=""` (decorative; the button is still named by the formatted price),
  `loading="lazy"`. **Coin images are tied to the base currency:** the image shows a face value in the base currency, so
  they are shown only when the page currency equals the base currency; in a Multishop store with another currency
  (converted amounts) the coins are plain text tiles (`offerFor` drops the coin images). The backend attaches its default
  coin images (10/20/50/100 Kč) only to shops whose base currency is CZK, so a shop with another base currency gets no
  default coin images at all (only images the merchant uploads). Coins without an image stay text tiles next to coins
  with images. The selected coin keeps the check mark and gets a small decorative heart badge.
- **Services:** a 40 px image (`alt=""`, lazy) before the name, in every currency.
- **Gift card:** a 92 x 92 thumbnail (`object-fit: cover`, `--dyska-radius`) in front of the card title and hint, as a
  link to the `full` image (`<a href target="_blank" rel="noopener noreferrer">`, like the storefront's own enlargeable
  images) named "Zvětšit náhled kartičky" / "Zväčšiť náhľad kartičky" (`aria-label`; not a merchant text, it cannot be
  overridden through `texts`), with a magnifier icon (SVG built with `createElementNS`, `aria-hidden`). A click opens
  the image in **Shoptet's own modal**: `shoptet.modal.open({ href: full, photo: true, title, maxWidth, maxHeight,
  onClosed })`, which Shoptet hands to `$.colorbox`, so the image opens like the other images in the shop, with the
  storefront's styles, focus handling, Esc / overlay close and scroll behaviour. `maxWidth` / `maxHeight` are read from
  `shoptet.modal.config` at the click, the limits Shoptet opens its own images with (`98%` / `95%` on the storefront);
  a missing config or a value that is not a non-empty string falls back to `95%` each. Colorbox loads the full
  image itself (with the page as referrer, like the storefront's own images; the URL is the validated CDN URL). Only
  documented colorbox options are passed. `title` (the visible caption) is the card title (`giftTitle`, possibly a merchant text) with
  `& < > " '` escaped (`escapeHtml` in `format.js`), because colorbox inserts the title as HTML. The enlarged image's
  `alt` is not the block's: Shoptet's colorbox patch takes it from the opener (`data-alt` or the `alt` of an `<img>`
  inside it), so with `shoptet.modal.open` it gets Shoptet's generic "image without description" text; the visible
  caption is the card title. This is known and accepted (the block does not override colorbox's `createImg`).
  `onClosed` moves the focus back to the thumbnail if it is still rendered, otherwise to the block heading (when the
  merchant set one) or the block itself (`tabindex="-1"` added only for that focus and removed on blur; nothing when the
  block is not rendered), always with `preventScroll`: colorbox returns the focus to the element it was opened from, and
  a modal opened through `shoptet.modal.open` has none. `shoptet.modal` is read from `window.shoptet` at render time
  (`aria-haspopup="dialog"` only when it exists) and again at every click. **Fallback:** without `shoptet.modal.open`
  (an unusual page or template), when it throws, for a click with another mouse button than the primary one, or for a
  click with a modifier key (Ctrl / Cmd / Shift / Alt), the click is not cancelled and the link opens the full image in a new tab; the thumbnail is therefore always a real control that
  does something. The block adds no element, listener or style outside its own root for this; hiding or destroying the
  block never closes a Shoptet modal (it could be another script's).

Template overrides: template rules with an id selector (`#content p`, `#content h3`, `#content img` ...) beat the block's
class rules, so `!important` is used selectively, only where such a rule would break the block's layout or legibility:

- **Images:** image rules use `img.dyska-...` selectors and set display, size, min/max size, margin, padding, border
  and `object-fit` explicitly. Only `width` and `height` of the coin, service and thumbnail images are `!important` (a
  template `img` rule would otherwise push the image out of its fixed slot). The crop rules (`scale`, `clip-path` under
  `data-crop`) are not `!important`; a template id-selector rule that sets
  `scale`, `clip-path` or `transform-origin` on `img` inside the cart would break the crop (none is known).
- **Headings and labels:** the block's own headings (`h2.dyska-block-title`, `h3.dyska-title`) and labels (service rows
  `label.dyska-service`, note labels) get `margin: 0`, `text-transform: none` and `letter-spacing: normal` as
  `!important` (measured: Disco adds 22 px below every `#content p`, a template `label` rule 4 px below each service row
  on 6 templates, Tango and Techno uppercase `h3`). Their font, size and colour are not `!important`.
- **Texts:** the subtitle, hints, the thanks line and the error are `<div>`s, not `<p>`s, so template `p` rules do not
  reach them.
- **Type scale:** the block root has `font-size: max(1em, 14px)` (a template with a 12 px base, like Tango, does not shrink
  it; a larger base is kept) and every size inside is relative to it; `text-transform` and `letter-spacing` are reset on
  the root and inherited. Headings have `line-height: 1.25` (the root inherits the template line-height, which can be an
  absolute value such as 18 px). Labels set `font: inherit`, so a plain template `label` rule does not change their size;
  a template rule with an id selector (`#content label { font-size }`) still does.
- **Limits:** a template rule with an id selector on `div` (`#content div { margin; text-transform }`) is not handled:
  it reaches the block root, the text `<div>`s and the coin grid, and the root `text-transform: none` reset does not hold
  against it. No Shoptet template measured has such a rule.
- **Merchant CSS:** to override the heading / label `margin`, `text-transform` or `letter-spacing`, custom CSS needs
  `!important`; to change the coin columns, it needs at least the specificity of the per-count rules (0,3,0), e.g.
  `.dyska-block .dyska-coins[data-count="4"]`.

Icon `fill`/`stroke` are set in the stylesheet (`.dyska-thumb-icon` and its children), not as SVG attributes, so
template `svg` / `path` rules cannot fill them. The thumbnail link resets `text-decoration` and `color` like the other
controls; a template rule with an id selector on `a` (`#content a:hover { ... }`) can still reach it.

Coin grid: coins are at least 84 px wide with an 8 px gap. The generic rule (`repeat(auto-fit, minmax(84px, 1fr))`, as
many columns as fit) never overflows but can leave one coin alone on the last row (4 coins at 268-359 px: 3 + 1). The
coin group carries `data-count` (the number of coins), and for 4-8 coins a rule per count takes the widest column count
that fits and leaves no single coin on the last row: 4 coins 4 or 2 x 2, 5 coins 5 or 3 + 2, 6 coins 6 or 3 + 3, 7
coins 7 or 4 + 3, 8 coins 8, 4 + 4 or 3 + 3 + 2 (`coinColumns` in `styles.js`). The width switch is a `clamp()` step
function of the container width in the min track size, so it follows the block's real width without JS or container
queries. Below the narrowest of those widths (and for 1-3 or more than 8 coins) the generic rule applies; only 3 and 5
coins below 268 px and 7 coins below 360 px can still end with a single coin.

Transitions (coin background, thumbnail hover zoom) are switched off for `prefers-reduced-motion: reduce`. Every rule of
the stylesheet is scoped to `.dyska-block`; the enlarged card image has no rules of the block (it is Shoptet's modal).

## Multishop

A Shoptet Multishop project has one add-on installation and several stores (sales channels), each with its own domain,
language and currency. The carrier products are priced once, in the project base currency (main price list); Shoptet
converts them in a store with another currency by the project exchange rate (measured: 10 CZK is charged as
`priceWithVat: 0.41` EUR at 24.5 CZK/EUR with 2 decimals).

- **Store identity:** `getShoptetDataLayer('salesChannelGuid')` (sent as `channel` only when it is a GUID; it is `null` for a
  domain not assigned to a channel, then the parameter is left out) and the store language (sent as `lang` only for `cs`/`sk`).
  The backend answers with the settings of that store, its texts already in that language, or `{"active":false}` when the
  add-on is off or the block is disabled for that store. `salesChannelId` is not used.
- **Currency gate:** the block renders when the page currency equals `baseCurrency`, or when `currencies` has a valid entry
  for it; otherwise (and in any language but `cs`/`sk`) it is not rendered. `currencyInfo.exchangeRate` from the data layer is
  **not** used: it is relative to the store's own default currency (1 in an EUR-only store), not to the project base currency.
  Only `currencyInfo.priceDecimalPlaces` is read: when the store states it and it differs from the backend `decimals`, the
  block is not rendered (it would show another precision than Shoptet charges); when the store does not state it, the
  backend `decimals` are used.
- **Display:** amounts stay base-currency minor units everywhere (config, carrier codes `DYSKA-TIP-<minor>`). In another currency
  they are converted for display by `convertPrice` (`currency.js`): `base / rate`, rounded to `decimals` places by `rounding`
  (`up` = ceil, `down` = floor, `math` = half-up), then formatted with `Intl.NumberFormat` in the page currency and
  language (whole amounts without decimals, as in the base currency). No VAT is recalculated: on the Shoptet SK test store
  (24.5 CZK/EUR, 2 decimals) 10, 20, 50, 100, 29, 79 and 40 CZK were charged as 0.41, 0.82, 2.04, 4.08, 1.18, 3.22 and
  1.63 EUR, exactly `convertPrice` with `math`.
- **Collapsed prices:** distinct base amounts may convert to the same amount. In another currency a tip converted to 0 is
  not offered, and of tips converted to the same amount only the first (smallest) is offered; a service or the gift card
  converted to 0 is not offered (its section is hidden). When nothing is left, the block is not rendered. A cart line of an
  item that is not offered gets the usual "no longer offered" notice.
- **Price check:** exact in the base currency (as before); in another currency the charged unit price (`priceWithoutDiscount`,
  fallback `priceWithVat`) may differ from the converted price by one minor unit at `decimals` (Shoptet's own rounding may
  differ). Every line is checked, whatever its quantity. Verified on 2026-12-23 in a store switched to EUR: both prices are
  in the page currency (the 10 Kč tip: `priceWithoutDiscount` 0.41 €, `priceWithVat` 0.37 € with a 10 % coupon; a product
  without a discount 9.21 / 9.21 €), and adding a carrier with the coupon applied passed the check.
- **Gift texts:** `sessionStorage` and the notes `ref` are per project (`eshopId`); stores live on different domains, so each has
  its own `sessionStorage` and nothing is shared or mixed between them.
- **Cart page:** `detectPage` checks the path first (`/objednavka/krok-2/`, `/objednavka/krok-1/`, then `/kosik/`) and only
  then the data layer `pageType` (`cart`, `thankYou`), so a cart at another path is still recognised by pageType `cart`
  (the Slovak store cart was verified at `/kosik/` and at the language-prefixed `/sk/kosik/`, pageType `cart`).
- **Older backend:** a config without `baseCurrency`/`currencies` behaves exactly as before (one currency, no conversion).
- **Release note:** a store in a language other than `cs`/`sk` no longer shows the block (previously it showed the Czech texts).

Contract of `currencies` (validated in `normalizeConfig`; an entry that fails is dropped, so that store simply does not
show the block):

- key: a three-letter currency code, upper-cased like `baseCurrency` / `currency` (`eur` is read as `EUR`); the base
  currency itself is ignored, and a code that appears twice after upper-casing (`eur` and `EUR`) is ambiguous and dropped;
- `rate`: a finite number within 1e-6 to 1e6 (inclusive), base-currency units per 1 unit of that currency;
- `decimals`: an integer 0-4, the decimal places of that currency (the precision shown and checked);
- `rounding`: one of `up` (ceil at `decimals`), `down` (floor at `decimals`) or `math` (half-up at `decimals`: a half goes
  up, 0.125 -> 0.13); a missing or unknown value is treated as `math`.

Without a valid `baseCurrency` (fallback `currency`) the whole map is ignored. The map is kept as a `Map`, so keys like
`__proto__` can do no harm.

## Backend contract

| Call | Used for |
| --- | --- |
| `GET /api/v1/public/config?eshopId=&channel=&lang=` (`channel`: sales channel GUID, `lang`: `cs`/`sk`, both optional) | `active`, `priceUnit:"minor"`, `parcelProtection`, `priorityShipping`, `giftCard` (`enabled`, `price`, `maxLength`, `allowMultiple`), `carriers` (`tips[{amount,code,image?}]`, `parcelProtection{code,image?}`, `priorityShipping{code,image?}`, `giftCard{code,image?}`; `image` see "Item images"), optional `appearance` and `texts` (see "Appearance and texts"; `texts` in the language of `lang`), `currency` and `baseCurrency` (the project base currency, all amounts are its minor units), `currencies` (`{"EUR": {"rate": 24.5, "decimals": 2, "rounding": "math"}}`: base units per 1 unit of each other currency, see "Multishop") |
| `PUT /api/v1/public/notes` `{eshopId, ref?, notes[]}` | store or overwrite the gift texts, returns `{ref}` |
| `DELETE /api/v1/public/notes` `{eshopId, ref}` | the customer deleted the text or removed the cards |

No cookies are sent (`credentials: "omit"`), the `ref` travels only in request bodies.

## TODO: verify on a live Shoptet shop

Open items (`[ ]`) are assumptions taken from measurements during development or from general Shoptet behaviour that were not
exercised against a live storefront. Checked items (`[x]`) were verified on the test shop `integritty.myshoptet.com`
(Multishop, Slovak store at `/sk/`) on 2026-12-23.

- [ ] Mount point on `/kosik/` per template: the list in `MOUNT_TARGETS` (`.cart-table`, `.cart-content`, `#content-wrapper`, `main`) is a guess. `<div id="dyska-mount">` overrides it.
- [ ] After a silent `addToCart`/`removeFromCart` the data layer `cart` is updated and `ShoptetDataLayerUpdated` fires; otherwise the block reports an error after 8 s. Whether the call returns a promise-like value resolving with `{code: 200|500}` (documented for the AJAX response) is also unverified; without it only the timeout applies.
- [x] Prices in `dataLayer.shoptet.cart[]` are unit prices with VAT in major units: `priceWithVat` after discounts (a 10 % coupon made the 20 tip 18; a 225 product at quantity 2 showed 202.5), `priceWithoutDiscount` before them (225 at quantities 1 and 2, the tip 20). Without a discount both are equal (CZK 225 / 225; EUR 9.21 / 9.21). The price check now compares `priceWithoutDiscount` (fallback `priceWithVat`, also when it is 0 or less) on every line, whatever its quantity.
- [x] Multishop price check in a foreign-currency store (EUR): `priceWithoutDiscount` is in the page currency (the 10 Kč tip showed 0.41 €, discounted by a 10 % coupon 0.37 € in `priceWithVat`), and adding a carrier with the 10 % coupon applied passed the check.
- [ ] `shoptet.cart.getCartContent(true)` exists and redraws the cart table (otherwise the block reloads the page after every change).
- [ ] `removeFromCart` semantics of `amount`: the block always removes the whole line and re-adds (it never uses `updateQuantityInCart`, whose semantics are unmeasured).
- [x] Step 2: `textarea#remark` and `#add-note` exist on `/sk/objednavka/krok-2/` (pageType `customerDetails`); the remark has no `maxlength`. On submit the hook appended `Venovanie: …` and the `[dyska:<ref>]` marker after the customer's own note; after a failed validation and a second submit the fragment was not duplicated. The order note in the Shoptet administration contained both. The thank-you page has pageType `thankYou` and the stored gift was cleared there.
- [ ] Step 2: whether `postSuccessfulValidation` is called on every submit path, and any server-side limit of the remark.
- [x] Mini cart: the template's side cart (`.cart-widget`) lists carrier lines like any other product. The block is not rendered there (by design, unchanged).
- [ ] "Quick checkout" is not handled (not seen on the test shop).
- [ ] Step 1 (`/objednavka/krok-1/`) does not show the block; decide whether it should.
- [x] Slovak URLs: on a language-prefixed Multishop store `/sk/kosik/`, `/sk/objednavka/krok-1/` (pageType `billingAndShipping`, the block is not shown) and `/sk/objednavka/krok-2/` work; earlier a Slovak store cart was verified at `/kosik/` with pageType `cart`.
- [ ] Multishop: the `rounding` values Shoptet uses for currencies (only `up`, `down`, `math` are known to the block) and whether Shoptet's conversion always stays within one minor unit of `convertPrice` (one EUR case passed, see above); step 2 and the order remark in a foreign-currency store.
- [ ] Template matrix (Classic, Step, Techno, Tango, Waltz, Disco, Samba and Designer templates): CSS conflicts, dark templates, mobile layout, keyboard and screen-reader behaviour.
- [x] Discounts and coupons: a coupon discounts the carriers too, unless the backend turns the `sales` flags of their price list off; the block accepts discounted carriers (see the price check). Known behaviour: carriers count towards Shoptet's free-shipping threshold (Shoptet has no per-product exclusion). A gift-with-order item coexists with the block without problems.
- [x] Known UX (not fixable in the block): every coin change (remove + add) makes Shoptet show its own flash message "Položka bola odobratá z košíka." It comes from the server response; the `silent` second argument of `cartShared` does not suppress it.
- [ ] CORS preflight for `PUT`/`DELETE` with `keepalive` when the page is closed (best effort).
- [ ] Addon Repository: `npm ci && npm run build -- --env production` is what is run (production origin from `--env production`), a `<style>` element injected by script is accepted (CSP), subfolders/flat layout of `src/footer`, no obfuscation, `--env` accepts only `production` or `development` (anything else fails the build; no `--env` means development).
- [ ] Item images: that the backend's uploaded images are served from `cdn.myshoptet.com` / `cdn-api.myshoptet.com`
  under `/usr/<shop host>/user/shop/<size>/<file>` (storefront product images verified on `cdn.myshoptet.com`; the
  block refuses anything else) and the coin tiles on the template matrix.
- [x] Shoptet's colorbox defaults: Shoptet sets `opacity: .65`, `maxWidth: "98%"`, `initialWidth: 700`,
  `initialHeight: 480` and the prev / next / close texts, and opens its own images with `shoptet.modal.config.maxWidth`
  (`98%`) and `maxHeight` (`95%`); the block passes the same `maxWidth` / `maxHeight` from `shoptet.modal.config`.
- [ ] Card image in Shoptet's modal: on `/kosik/` `shoptet.modal.open` exists and opens the `big` cut as a photo (colorbox
  loaded on the cart page) and fits it on a phone; the caption (`title`) looks right in the
  template, and an escaped title (`&`, `"`) shows as typed; Esc, overlay click and the close button work and `onClosed`
  returns the focus to the thumbnail (keyboard: Enter on the thumbnail, then Esc); the colorbox dialog is above sticky
  headers; no global Shoptet handler intercepts the click on the thumbnail link; the fallback (new tab) on a page
  without `shoptet.modal`.
- [ ] Backend: the public config now carries `currency` / `baseCurrency`, `currencies`, the optional `appearance` / `texts` customisation, and accepts `channel` / `lang`; the built-in default texts exist in Czech and Slovak only.
- [ ] The backend fallback for the dedication text only reads a remark that starts with the gift label, so the unmarked fragment is written first. With a marker the fragment follows the customer's text (the `ref` marker is used, so the fallback only matters when the stored note expired). The fallback takes the whole remark as the gift text, including the customer's own lines below the fragment.
