// Block renders without item images, shared by the backward-compatibility test (test/images.test.js) and by the
// capture of its fixture (view-no-images.json). The fixture holds `root.outerHTML` of each scenario as rendered by the
// code of release 0.4.0 (commit f9b1b6c, before item images existed). It was generated in a detached checkout:
//   git worktree add --detach <tmp> f9b1b6c && ln -s "$PWD/node_modules" <tmp>/node_modules
//   cp test/fixtures/view-scenarios.js <tmp>/test/fixtures/ and a vitest file in <tmp>/test/ that writes
//   JSON.stringify(renderScenarios({ normalizeConfig, textsFor, createView }), null, 2) to view-no-images.json
//   git worktree remove --force <tmp>
// Only the modules are passed in, so the same scenarios run against the old and the current code.
import { CONFIG } from "../helpers.js";

const BASE_STATE = {
  visible: true,
  busy: false,
  error: false,
  tipCode: null,
  services: { parcelProtection: false, priorityShipping: false },
  cardCount: 0,
  texts: [],
  orphans: 0,
};

const CUSTOMISED = {
  ...CONFIG,
  appearance: { accentColor: "#AA3300", borderColor: "#cccccc", borderRadius: 12 },
  texts: { blockTitle: "Něco navíc", blockSubtitle: "Pro radost", tipTitle: "Spropitné" },
};

const SINGLE_CARD = { ...CONFIG, giftCard: { ...CONFIG.giftCard, allowMultiple: false }, priorityShipping: { enabled: false, price: 0 } };

const SCENARIOS = [
  ["initial", CONFIG, "cs", [BASE_STATE]],
  [
    "selected",
    CONFIG,
    "cs",
    [
      BASE_STATE,
      {
        ...BASE_STATE,
        tipCode: "DYSKA-TIP-2000",
        services: { parcelProtection: true, priorityShipping: false },
        cardCount: 2,
        texts: ["Všechno nejlepší", ""],
        orphans: 1,
        error: "price",
      },
    ],
  ],
  ["busy-slovak-customised", CUSTOMISED, "sk", [BASE_STATE, { ...BASE_STATE, busy: true, cardCount: 1, texts: ["Ahoj"] }]],
  ["single-card-hidden", SINGLE_CARD, "cs", [{ ...BASE_STATE, cardCount: 1 }, { ...BASE_STATE, visible: false, cardCount: 1 }]],
];

export function renderScenarios({ normalizeConfig, textsFor, createView }) {
  const out = {};
  for (const [name, raw, language, states] of SCENARIOS) {
    const config = normalizeConfig(structuredClone(raw));
    const handlers = { onTip() {}, onService() {}, onCards() {}, onNote() {}, onRemoveOrphans() {} };
    const view = createView({ config, text: textsFor(language, config.texts), fmt: (m) => `${m / 100} Kč`, handlers });
    document.body.appendChild(view.root);
    for (const state of states) view.update(state);
    out[name] = view.root.outerHTML;
    view.root.remove();
  }
  return out;
}
