# Shared UI icons — Lucide

Twiggle uses **Lucide 1.84.0**, vendored from the official `lucide` npm package (ISC). See `third_party/lucide/LICENSE` for the complete upstream notice, including retained upstream attributions, and `provenance.json` for registry integrity and per-module SHA-256 values. No CDN, network load, npm runtime or external font is required.

## Contract

All app-owned UI graphics use `researchloop/static/shared/icons.mjs` and the frozen finite node map `lucide-nodes.mjs`. `icon()` creates namespaced DOM nodes and attributes, never HTML strings. Unknown, inherited-property and malicious names fall back to the official question-circle. Size is closed to20/24; other values use20. Both sizes have a24-unit viewBox,2-unit rounded stroke, no fill and `currentColor`. The actual DS CSS tokens own their computed size and stroke; surrounding type, palette and spacing remain unchanged.

Use20 for row actions, grips, disclosures and inline actions,24 for header navigation and larger decorative entry/receipt marks. Icons are decorative (`aria-hidden=true`, `focusable=false`); label the owning control, retain actual status/error text and native live regions. In the existing64px participant status slot at320px, hide the decorative check rather than truncate the word Saved or shrink typography. `setIcon` does not replace controls/listeners. `iconText` keeps text as a text node. Static hydration is limited to app-authored `data-ui-icon` markers; never parse labels for icon names. Keep44×44 interactive targets and the existing compact row tracks. Grips are six dots, menus vertical ellipsis. Home returns to Studies; the separate previous-step chevron navigates the four-step flow.

Application role aliases `home`, `circle-help`, `triangle-alert` intentionally map to upstream1.84 names `house`, `circle-question-mark`, `triangle-exclamation-point`. Definitions are copied exactly, not redrawn.

## Surface inventory

| Owner | Treatment |
|---|---|
| u1/card-editor-v2 | Home, Settings, close settings, previous-step → shared Lucide; all four researcher steps and all methods share this owner. Four-step sequence/progress is unchanged. |
| u1/researcher | Study-list Create plus, legacy setup/back, row actions, accepted-location check, legacy placement menu, completed stage check, add-only glyph and footer chevrons → Lucide. Ordinary text-only actions remain text. |
| u1/setup + researcher template | Setup direction glyphs → Lucide. Native radio inputs remain native. Both explanatory method illustrations remain original decorative diagrams. |
| u1/publish | Disclosure chevron, version-results chevron and live-state check → Lucide; real text, links and disclosure state preserved. |
| u2/author | Card/group grips, branch disclosure and fixed-group menu → Lucide. Initial/toggled Collapse/Expand labels are accurate. |
| u3/author | Resource/placement actions, six-dot grips and hierarchy disclosure → Lucide. Native inputs/checkboxes/selects remain semantic controls. |
| u2/sort | Participant card/group grips, vertical menu, directional disclosure, fixed-group lock and naming warning → Lucide. Fixed groups remain immovable. Accessible warning/fixed labels retained on their owning semantic wrappers. |
| u2/spatial | Inline save/check and cancel/X, canvas hand, plus/minus zoom, dismiss and responsive tray arrows → Lucide. Existing whole-row drag exclusion for controls and editing headers is retained. |
| u1/participant | All-method consent facts, completion check, Help and forced-open group disclosure → Lucide. Review, decline, resume/recovery and tree activity use native/text controls rather than invented icons. |
| u2/tree-view | Branch chevron and collapse-minus → Lucide. Quantitative SVG lines, join dots, endpoints, broken axis and other analytical marks are NOT UI icons and remain data-derived. |
| u2/matrix-view | Show/hide-full-text plus/minus → Lucide; remains icon+text underline link-style button, honest enabled/disabled state. Range arrows become explicit Before/After/more-rows-below text. All analytical swatches and same-card/empty marks remain analytical semantics. |
| u1/api, authentication/admin, u4 evidence/candidate/export, u5 governance, preview/recovery | Shared Saved check uses Lucide via the existing live announcer. App-owned authentication/admin/evidence/recovery controls are otherwise native or text-only, with no bespoke glyph to replace. No decorative icon is added to text-only actions merely to claim coverage. |

## Deliberately retained non-icons

- Twiggle brand mark/logo, native form markers and native details indicators.
- Numbered stages/progress segments and genuine numeric badges.
- Matrix analytical swatches, dendrogram quantitative paths/dots and route-path separators (` › `) in text evidence.
- Original grouped-card and branching-tree method illustrations, not navigation icons.
- CSS visual affordances such as borders, focus rings, progress tracks, scroll-peek gradients and drag previews.

Source audit: outside the shared renderer, namespaced SVG creation remains only in the analytical tree plot. Template inline SVG remains only in the two method illustrations. No custom path/emoji UI controls remain. Source inventory is broader than browser acceptance: do not claim every permission/error branch was reached solely from this audit.

## Qualification

`tests/portable/icons.test.mjs` covers the real renderer, exact version, finite map, safe fallback, inert SVG markup,20/24 role sizes, labels, static hydration idempotence and cross-screen glyph ownership. Existing interaction tests retain movement, keyboard, naming and recovery contracts. QA evidence records actual Chromium touch initiation/drop/cancellation and WebKit non-drag fallback; this is not physical iPhone acceptance. No backend contract, database schema, study definition, version or response is intentionally changed by this icon update.
