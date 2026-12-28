# Brand identity

Status: **Definitive palette (v5.2).** The Midnight, Cobalt and Jade identity is the only approved GO palette. The old purple, orange and white identity is superseded and is not an active design option. Logo direction and the trademark review remain open.

Full specification: `docs/34-design-system-specification.md` (brand and design tokens). Accessibility record: `docs/35-accessibility-verification.md`. Platform coverage: `docs/36-platform-coverage.md`. Typography licence: `docs/37-typography-licence.md`.

Files (migrated to v5.2 on branch `feature/brand-identity-website`):
- `packages/design-tokens/`: the token source. Values are v5.2; the drift test keeps the website file in step.
- `packages/ui/src/tokens.css`: the live website tokens, v5.2 light and dark.
- `apps/web/src/styles.css`, `apps/web/src/js/app.js`: website styling and header. The header is a midnight band with the white wordmark.
- `brand/logo/`, `apps/web/src/img/`: wordmark and app icon in midnight and white, provisional artwork. Travel illustrations recoloured from the retired navy, teal and champagne values to the six brand colours.
- `packages/notify/`: notification templates use midnight, cobalt and graphite.

---

## 1. Definitive palette

| Name | Hex | Role |
|---|---|---|
| Midnight Blue | `#17324D` | Brand foundation: logo, brand bands, hero overlays |
| Cobalt | `#2447D8` | Primary action, links, focus. The main conversion colour |
| Jade | `#0F766E` | Secondary action and positive states |
| Warm Amber | `#FFB86B` | Restrained highlight. Fill only on light, never text on white |
| Cloud White | `#F5F7FA` | Light page background, primary text on dark |
| Graphite | `#171923` | Primary text on light, labels on amber |

Surfaces: white `#FFFFFF` on light; dark background `#101521`, dark surface `#1B2434`, dark raised `#263247`. Secondary text: `#475467` (light), `#B8C2D3` (dark). Dark links: `#AFC0FF`. Input border: `#667085` (light).

Principles: clarity over decoration, trust over gimmicks, function over visual noise. Premium, modern, restrained and globally credible.

## 2. Usage summary

- Midnight establishes identity. Cobalt is the primary conversion colour. Jade is for secondary actions and positive states.
- Amber is used sparingly: at most one highlight per card and one per screen region.
- Cloud is for light surfaces; graphite is for strong text.
- No gradients beyond the photography scrim, no heavy shadows.
- Status is always shown with an icon and a text label, never by colour alone.
- Inline links are weight 700 with a permanent underline (an approved accessibility exception). Navigation links are weight 600 without underline. Full rules are in `docs/34`, Part A, section 5.

## 3. Superseded identities (historical only, not active)

These values are recorded for history. Do not use them.

| Identity | Values | Status |
|---|---|---|
| Purple, orange and white (12 Nov 2026) | Brand Purple `#512584`, Brand Orange `#FF5738`, White `#FFFFFF`, dark background `#2B1248`, dark surface `#3B1B63`, ink `#1A0B2E` | **Superseded** by the definitive palette in section 1 |
| Midnight Navy and Deep Teal (earlier) | Midnight Navy `#142B3D`, Deep Teal `#006B64`, Sea Glass `#72D6C8`, Champagne `#B68D5D`, Porcelain `#F6F7F5`, surface `#1B3749` | **Superseded** |

The retired purple and orange values no longer appear in active token, style, template or logo files. They remain only in documentation that records the history, in the design-token test that asserts they are absent, and in the superseded-value comments of `packages/design-tokens/src/palette.ts`.

## 4. Logo: open

- The earlier first-pass mark (Sea Glass arc) is withdrawn.
- Concept B (gateway arch with departure line) is recommended, subject to a trademark and similarity search. Concept A (monogram G) is at risk of resembling a major search brand's G. Concept C (route points) fails at small sizes. Concept files: `brand/concepts/`.
- The "GO" wordmark and app icon are provisional recreations, now drawn in midnight (with an amber accent on the icon). They must be replaced once the logo direction is approved and master artwork is supplied. They must not be used as final, and no logo approval is implied.
- Trademark: the name "GO" and the G letterform are not cleared. A trademark search by counsel is outstanding (`docs/10`).

## 5. Open items

1. Logo direction and master artwork (replace purple wordmark and icon).
2. Trademark and similarity searches for the name and the chosen mark (`docs/10`).
3. Approve the warning and error hues as additional tokens (`docs/34`, Part A, section 8).
4. Inter licence verification before bundling (`docs/37`).
5. Migration of the superseded values: implemented on `feature/brand-identity-website` (website, notifications, tokens, logo and illustrations). Human visual and screen-reader review and merge approval are still required.

## Update history

- **v5.2 (this revision):** Midnight, Cobalt and Jade palette adopted as definitive. Purple and orange superseded. Full specification added in `docs/34` to `docs/37`.
- **12 Nov 2026:** purple and orange palette recorded. Now superseded.
- **Earlier:** Midnight Navy and Deep Teal proposals. Now superseded.
