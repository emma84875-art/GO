# GO design-system specification (v5.2)

Status: DEFINITIVE SPECIFICATION. This document records the approved GO brand identity and the design-system rules for the website, Android and iOS. It is documentation only. No implementation, token package, website style, mobile application, backend, database, payment or supplier code is changed by it. Implementation begins only after explicit owner approval.

Superseded: the purple, orange and white identity (`docs/09-brand-identity.md`, "Update 12 Nov 2026") and the earlier navy and teal palette. Neither is an active design option.

Implementation status (branch `feature/brand-identity-website`): the v5.2 tokens are implemented in `packages/design-tokens`, the live website token file `packages/ui/src/tokens.css`, `apps/web/src/styles.css`, the header logo, the notification templates and the travel illustrations. The open items in section B12 for those files are closed on that branch. The logo artwork is still provisional, the Inter licence is not verified verbatim, and the human reviews in `docs/35` and `docs/36` are still required. Deployment to the live site is a separate step (see the checkpoint report).

Companion documents: `docs/09-brand-identity.md` (identity summary), `docs/35-accessibility-verification.md` (full contrast matrix), `docs/36-platform-coverage.md` (product and platform mapping), `docs/37-typography-licence.md` (licence status).

Part A is the brand identity. Part B is the design-token specification and migration plan.

# Part A: brand identity

Status: PROPOSAL v5 for owner approval. Specification only. No source, token package, website, backend or database file has been changed. Supersedes v4 (same date). Companion documents (revised 26 Dec, final handover): `docs/35-accessibility-verification.md`, `docs/34-design-system-specification.md` (Part B), `docs/37-typography-licence.md`, `docs/36-platform-coverage.md`.
Supersedes: the purple, orange and white identity (`docs/09-brand-identity.md`, "Update 12 Nov 2026") and the earlier navy and teal palette.
Companion documents: `docs/35-accessibility-verification.md`, `docs/34-design-system-specification.md` (Part B) (token mapping and migration plan), `docs/37-typography-licence.md`, the master GO blueprint (kept outside the repository; see the gaps list in docs/34, Part B) section 12.

Values marked **PROPOSED** are not in the owner's brief. Each needs approval before implementation. Values marked **BRIEF** come directly from the owner's brief.

---

## 1. Brand primitives

| Name | Hex | Status | Semantic role | Intended usage |
|---|---|---|---|---|
| Midnight Blue | `#17324D` | BRIEF | Brand foundation | Logo, brand bands (header and footer on the light theme), hero overlays, brand headings. Not a body-text colour on dark. |
| Cobalt | `#2447D8` | BRIEF | Primary action and interactive | Primary buttons, links, focus ring, selected navigation, active filters. The main conversion colour. |
| Jade | `#0F766E` | BRIEF | Secondary action and positive state | Secondary buttons, success status, "included" or "refundable" markers. |
| Warm Amber | `#FFB86B` | BRIEF | Restrained highlight | Single deal or "best value" tag per card or region. Never text on white, never a border on white. |
| Cloud White | `#F5F7FA` | BRIEF | Light background | Light page background; primary text on dark. |
| Graphite | `#171923` | BRIEF | Strong text | Primary text on light, labels on amber, dark-contrast text. |

Neutral surface: `#FFFFFF` (light surface and text on cobalt and jade). This is the surface white used in the brief's light theme; it is not a brand colour.

Retired: `#512584` (Brand Purple), `#FF5738` (Brand Orange), `#2B1248`, `#3B1B63`, `#1A0B2E`, and the navy and teal values. None of these may remain as active brand tokens.

---

## 2. Light theme

| Token | Hex | Status | Role | Usage |
|---|---|---|---|---|
| `background` | `#F5F7FA` | BRIEF | Page background | Behind cards and content |
| `surface` | `#FFFFFF` | BRIEF | Cards, panels, inputs | Booking cards, forms, dialogs |
| `text` | `#171923` | BRIEF | Primary text | Headings, body, prices |
| `textSecondary` | `#475467` | BRIEF | Secondary text | Metadata, helper text, timestamps |
| `primary` | `#2447D8` | BRIEF | Primary action fill | Main CTA; label `#FFFFFF` (7.08:1) |
| `primaryHover` | `#1F3FCC` | PROPOSED | Primary hover fill | Label `#FFFFFF` (7.95:1) |
| `primaryPressed` | `#1A34B0` | PROPOSED | Primary pressed fill | Label `#FFFFFF` (9.71:1) |
| `secondary` | `#0F766E` | BRIEF | Secondary action fill | Label `#FFFFFF` (5.47:1) |
| `secondaryHover` | `#0D6B63` | PROPOSED | Secondary hover fill | Label `#FFFFFF` (6.36:1) |
| `secondaryPressed` | `#0A5550` | PROPOSED | Secondary pressed fill | Label `#FFFFFF` (8.65:1) |
| `accent` | `#FFB86B` | BRIEF | Highlight fill | Fill only, label `#171923` (10.27:1) |
| `accentHover` | `#FFA94F` | PROPOSED | Highlight hover fill | Label `#171923` (9.20:1) |
| `accentPressed` | `#F59E45` | PROPOSED | Highlight pressed fill | Label `#171923` (8.22:1) |
| `link` | `#2447D8` | BRIEF | Link text | Inline: weight 700 with underline. Navigation: weight 600, no underline (section 5) |
| `linkHover` | `#1F3FCC` | PROPOSED | Link hover | Colour change plus cursor |
| `linkPressed` | `#1A34B0` | PROPOSED | Link pressed | |
| `border` | `#D9DEE7` | PROPOSED | Decorative divider | Dividers and card edges that carry no meaning. Not a control boundary (1.35:1 is intentional and is not used for controls). |
| `controlBorder` | `#667085` | PROPOSED | Input and control boundary | Text inputs, checkboxes, radio outlines (4.97:1 on white, 4.64:1 on cloud) |
| `focus` | `#2447D8` | BRIEF | Focus ring | 2px ring, 2px offset (7.08:1 on white, 6.59:1 on cloud) |
| `disabledFill` | `#E8ECF2` | PROPOSED | Disabled control fill | Exempt from contrast, reported |
| `disabledText` | `#5B6578` | PROPOSED | Disabled label | 4.95:1 on `disabledFill`, 5.87:1 on white |
| `success` | `#0F766E` | BRIEF (via jade) | Success status text and icon | 5.47:1 on white |
| `info` | `#2447D8` | BRIEF (via cobalt) | Information status | 7.08:1 on white |
| `warning` | `#9A5B00` | **PENDING OWNER DECISION** | Warning status text and icon | 5.43:1 on white, 5.06:1 on cloud. Adjusted in v5 for colour-vision separation (ΔE 13.6, was 3.8). No warning hue exists in the six brand colours. See section 8. |
| `error` | `#A4161A` | **PENDING OWNER DECISION** | Error status text and icon | 7.75:1 on white. No error hue exists in the six brand colours. See section 8. |

Light theme rules:
- Midnight may be used as a brand band with white or cloud text (`#FFFFFF` on `#17324D` 13.13:1, `#F5F7FA` on `#17324D` 12.23:1).
- Amber is never text on white, never a border on white, and never an icon-only meaning on white (`#FFB86B` on white is 1.70:1).
- Cobalt text is used only on white or cloud. Cobalt text on the midnight band is not permitted (contrast not measured; avoid).

---

## 3. Dark theme

| Token | Hex | Status | Role | Usage |
|---|---|---|---|---|
| `background` | `#101521` | BRIEF | Page background | |
| `surface` | `#1B2434` | BRIEF | Cards, panels | |
| `raised` | `#263247` | BRIEF | Menus, dialogs, popovers, selected cards | Elevation is shown by surface steps, not shadows (owner decision) |
| `text` | `#F5F7FA` | BRIEF | Primary text | 17.00 / 14.51 / 12.01 on bg / surface / raised |
| `textSecondary` | `#B8C2D3` | BRIEF | Secondary text | 10.16 / 8.67 / 7.18 |
| `link` | `#AFC0FF` | BRIEF | Link text | 10.26 / 8.76 / 7.24. Inline: weight 700 with underline. Navigation: weight 600. |
| `primary` | `#2447D8` | BRIEF | Primary action fill | Label `#FFFFFF` (7.08:1). Requires `controlBorder` for its edge (section 4). |
| `primaryHover` | `#1F3FCC` | PROPOSED | Primary hover fill | Label `#FFFFFF` (7.95:1). Requires `controlBorder`. |
| `primaryPressed` | `#1A34B0` | PROPOSED | Primary pressed fill | Label `#FFFFFF` (9.71:1). Requires `controlBorder`. |
| `secondary` | `#0F766E` | BRIEF | Secondary action fill | Label `#FFFFFF` (5.47:1). Fill vs bg 3.33:1. |
| `secondaryHover` | `#0D6B63` | PROPOSED | Secondary hover fill | Label `#FFFFFF` (6.36:1) |
| `secondaryPressed` | `#0A5550` | PROPOSED | Secondary pressed fill | Label `#FFFFFF` (8.65:1) |
| `accent` | `#FFB86B` | BRIEF | Highlight fill and accent text | Label `#171923` on fill (10.27:1). Amber text on bg 10.70:1, on surface 9.14:1, on raised 7.56:1. |
| `accentHover` | `#FFA94F` | PROPOSED | Highlight hover | Label `#171923` |
| `accentPressed` | `#F59E45` | PROPOSED | Highlight pressed | Label `#171923` |
| `controlBorder` | `#8C9AB5` | PROPOSED | Non-text control boundary | 6.43 / 5.49 / 4.54 on bg / surface / raised (passes 3:1 on all three). Used as a 1px ring on filled cobalt, jade and amber controls and on outlined controls. |
| `border` | `#2B3A55` | PROPOSED | Decorative divider | Decorative only (1.60:1 on bg, intentionally not a control boundary) |
| `focus` | `#AFC0FF` | PROPOSED | Focus ring | 2px, 2px offset. 10.26 / 8.76 / 7.24 on bg / surface / raised. Cobalt is not used for focus on dark (2.20 to 2.58:1 as a boundary). |
| `disabledFill` | `#2B3A55` | PROPOSED | Disabled control fill | Exempt, reported (1.60:1 on bg) |
| `disabledText` | `#AAB6CB` | PROPOSED | Disabled label | 5.58:1 on `disabledFill`, 7.61:1 on surface |
| `success` | `#3FCFB4` | **PENDING OWNER DECISION** | Success text and icon on dark | Not in the brief. Jade `#0F766E` as text on dark is 3.33:1 and fails, so jade is used for success fills only. 9.38 / 8.01 / 6.62 on bg / surface / raised. |
| `info` | `#AFC0FF` | BRIEF (via link colour) | Information status | As link colour |
| `warning` | `#FFB86B` | BRIEF (via amber) | Warning status | Amber text 10.70:1 on bg. Amber is still limited to one highlight per region (section 6). |
| `error` | `#FF8A80` | **PENDING OWNER DECISION** | Error status text and icon | Not in the brief. 7.99:1 on bg, 6.82:1 on surface. |

Dark theme rules:
- Midnight `#17324D` is a brand band colour on the light theme. It is not a dark-theme surface; the dark theme uses `#101521`.
- Jade is never text on dark. It may fill a control with a white label.
- Cobalt is never a focus ring or text on dark.
- Purple is retired. The old dark-theme rule ("purple never on dark") no longer applies because purple is removed.

---

## 4. Control edges, hover, pressed and disabled

- Filled controls on dark (cobalt, jade, amber) carry a 1px `controlBorder` ring so the control edge meets 3:1 against every dark surface. Cobalt fill alone is 2.58, 2.20 and 1.82:1 on bg, surface and raised. This is the resolution of blueprint section 19 item 15 for the controls.
- Filled controls on light need no extra ring: cobalt on white is 7.08:1, jade on white 5.47:1.
- Outlined controls on light use `controlBorder` `#667085`. The lighter greys `#D0D5DD` (1.47:1), `#98A2B3` (2.58:1) and `#8D96A7` (2.98:1) fail and must not be used for input boundaries.
- Hover and pressed states darken the fill (cobalt, jade) or deepen the amber fill. Every hover and pressed label passes 4.5:1 (see the accessibility report).
- Disabled: `disabledFill` with `disabledText`. Disabled text passes 4.5:1 on its fill in both themes. Disabled controls are exempt from the 3:1 non-text rule under WCAG 1.4.3 and 1.4.11, and are reported as such. A disabled control must also carry a text or icon cue, not colour alone.

---

## 5. Links, focus and underlines (final, approved exception)

- **Inline links** (inside paragraphs, descriptions and long-form content): weight 700, approved link colour (`#2447D8` light, `#AFC0FF` dark) and a PERMANENT underline (1px, offset 3px). This is a deliberate accessibility exception to the original no-permanent-underlines rule, adopted to meet WCAG 1.4.1 for inline links (the underline is the non-colour cue).
- **Standalone navigation links**: weight 600, no permanent underline, colour only plus a hover surface tint.
- **Hover**: stronger colour (`#1F3FCC` light, `#D2DCFF` dark) and a thicker underline (2px) on inline links.
- **Keyboard focus**: visible 2px outline, 2px offset, cobalt on light and `#AFC0FF` on dark, on every interactive element.
- **Buttons** remain visually distinct from text links: filled or outlined shapes, minimum 44 px target, no underline.
- **No arrow glyphs** are used as substitutes for inline-link distinction.
- The base stylesheet therefore sets `text-decoration: underline` only on inline links (class `link-inline`) and `text-decoration: none` on navigation and button links.

## 6. Usage rules and amber budget

- Midnight establishes identity (logo, brand bands, hero overlays).
- Cobalt is the primary conversion colour (search, book, pay, confirm).
- Jade is for secondary actions and positive states (included, refundable, confirmed).
- Amber is used sparingly: at most one amber highlight per card, and at most one amber region on a screen. Amber never carries the primary CTA, prices or error messages.
- Cloud is for light surfaces; graphite is for strong text.
- No gradients beyond a single subtle hero scrim, no heavy shadows, no decorative effects. Clarity over decoration, trust over gimmicks, function over visual noise.

---

## 7. Typography

- Typeface: Inter.
- Licence status: NOT VERIFIED VERBATIM. The licence identity (SIL Open Font License 1.1, "Inter" a Reserved Font Name by Rasmus Andersson) is supported by the official OFL summary page and the rsms/inter repository page. The full OFL text and Inter's copyright line were not retrieved. See `docs/37-typography-licence.md`. Bundling is blocked until `OFL.txt` and Inter's `LICENSE.txt` are downloaded directly and their SHA-256 values are recorded.
- Required notices when bundled: the OFL 1.1 text and Inter's copyright notice, unmodified, distributed with the font. The font may not be sold by itself. Modified versions may not use the name "Inter" without written permission.
- Scale, spacing, radii, shadows, breakpoints and grid: retained from the approved token set, with `bodyLarge` renamed `lead` (owner decision).
- Typographic emphasis uses weight, not underline.

## 8. Owner decisions

1. **Warning and error hues.** Approve the adjusted light warning `#9A5B00` (replacing `#7A4B00`; ΔE 13.6 under colour-vision simulation, was 3.8), the error `#A4161A`, and the dark pair `#FFB86B` and `#FF8A80`. These are additional semantic tokens; the six brand colours are unchanged. Status must always carry an icon and a text label.
2. **Dark success text.** Approve `#3FCFB4` for success text on dark (additional token), or use cloud text with a jade icon.
3. **Dark control ring.** Approve the 1px `#8C9AB5` ring on filled dark controls and outlined controls, and `#AFC0FF` for dark indicators and focus.
4. **Inline link exception (approved in principle).** Inline links are weight 700 with a permanent underline. Confirm the exception, and confirm that navigation links stay without underline.
5. **Disabled values.** Approve `#E8ECF2` and `#5B6578` (light), `#2B3A55` and `#AAB6CB` (dark).
6. **Hover and pressed values.** Approve derived shades, and the unmeasured dark link hover `#D2DCFF` (must be measured before use).
7. **Photography overlays.** Approve the scrim rules in section 12 (midnight at 0.70 for cloud or white text; 0.85 panels for any text).
8. **Inter licence.** Owner or a session with direct access to download `OFL.txt` and Inter `LICENSE.txt`, record SHA-256, and confirm the notices before bundling.
9. **Human colour-vision review** of the status set.

## 9. Visual review by surface

Evaluated as a premium international travel platform across flights, hotels, cars, packages, cruises, activities, vacation rentals, accounts and booking management.

- **Search forms:** white surface on cloud, graphite labels, `controlBorder` input edges, cobalt search button. Amber not used. Passes.
- **Destination photography:** Midnight scrim behind white headline text. Not verified until the scrim is approved and each image is measured (owner decision 9).
- **Booking cards:** white surface, graphite title and price, secondary text for metadata, jade for a "refundable" or "included" marker, at most one amber tag. Passes.
- **Checkout:** cobalt primary "Pay" and "Continue", jade secondary "Back to edit", no amber on prices, explicit status text for errors. Passes.
- **Account pages:** cloud background, navigation links at weight 600, inline links at weight 700 with underline, clear focus. Passes.
- **Dashboards and booking management:** status shown by icon and text plus the status colour; no status colour carries meaning alone. Depends on owner decision 1.
- **Mobile navigation:** graphite labels on white, active item in cobalt with weight 600 and an indicator bar of cobalt (3:1 against white is met). Passes.

Amber dominance: amber appears at most once per card and once per screen region. Checkout and pricing screens contain no amber except an optional single "best value" tag.

---

## 10. Cross-platform guidance (design system)

The same token names and values are used on web, Android and iOS. The platform only chooses how the tokens are expressed.

- **Web:** CSS custom properties generated from the token package, for light and for `prefers-color-scheme` dark, plus `[data-theme]` overrides. Token names are kebab-case (`--color-primary`).
- **Android:** Compose colour roles in a light and a dark scheme with the same role names (`primary`, `secondary`, `accent`, `controlBorder`, `focus`). Dark is selected from the system setting, with a manual override.
- **iOS:** asset catalogue colours with Any and Dark appearances, using the same role names. Dark is selected from the system setting, with a manual override.
- Every platform must pass the same contrast table. A platform may not substitute a colour that is not in the token set.
- Typography: Inter on all platforms where licensed and bundled; system font fallback otherwise.
- Focus: 2px ring on web; system focus or a 2px ring on Android and iOS with the same colours.

Status: this section is a specification. No platform code was written or changed.

---

## 11. Retired and superseded references (see also `docs/36-platform-coverage.md` for product and platform mapping)

See `docs/34-design-system-specification.md` (Part B), section 7, for the complete list of files and lines that must change.

## 12. Photography and overlays

Measured in `docs/35-accessibility-verification.md`, section 6. Blending uses gamma-encoded sRGB, as browsers do. Worst case is a pure white photograph behind the scrim; pure white is the maximum sRGB value, so no real photograph is brighter than the case measured.

| Use | Scrim | Allowed text | Measured (worst case) |
|---|---|---|---|
| Hero, light theme | Midnight `#17324D` at 0.70 | Cloud `#F5F7FA`, white `#FFFFFF` | 4.77:1 and 5.12:1 on composite `#5D7082` |
| Hero, dark theme | `#101521` at 0.70 | Cloud, white | 6.32:1 on composite `#585B64` |
| Panel over image (any text, including secondary) | Midnight at 0.85 | Cloud, secondary `#B8C2D3` | 7.65:1 and 4.57:1 on composite `#3A5168` |
| Standard scrim with secondary text | Midnight at 0.70 | none | 2.85:1, FAIL, not permitted |

Rules:
1. Over photographs, use cloud or white text only. Secondary text needs a 0.85 panel.
2. Card, banner and property text sits on a solid surface below the image, not on the image.
3. Hero overlays use only the scrim tokens above. No gradient beyond the scrim.
4. Badges on images carry their own fill: amber with graphite label (10.27:1), or cobalt with white label (7.08:1).
5. Buttons on images are solid fills, never ghost or outlined buttons.
6. The worst case bounds every photograph, so these values hold for any image. Each hero image is still visually checked before publication.

## 13. Semantic colour tokens (final, pending approval)

| Token | Light | Dark | Use | Light contrast | Dark contrast |
|---|---|---|---|---|---|
| `success` | `#0F766E` (jade) | `#3FCFB4` | Success icon and text | 5.47:1 white | 9.38:1 bg |
| `info` | `#2447D8` (cobalt) | `#AFC0FF` | Information icon and text | 7.08:1 white | 10.26:1 bg |
| `warning` | `#9A5B00` | `#FFB86B` (amber) | Warning icon and text | 5.43:1 white | 10.70:1 bg |
| `error` | `#A4161A` | `#FF8A80` | Error icon and text | 7.75:1 white | 7.99:1 bg |

Rules: every status shows an icon and a text label. No status tint backgrounds (owner decision carried over). Amber is never light-theme warning text; the light warning is the darker `#9A5B00`.
Colour-vision: light minimum ΔE 13.6, dark minimum ΔE 16.3 (indicative; human review required).

# Part B: design-token specification and migration plan


Status: specification only (v5). The `packages/design-tokens` package has NOT been modified. Implementation waits for owner approval of `docs/34-design-system-specification.md` (Part A) and of the owner decisions in section 8.
Supersedes: the v4 design-token specification and earlier revisions (not kept in the repository)  (purple and orange, and the v4 warning `#7A4B00`).

---

## B1. Primitives (`palette.ts`)

Each swatch keeps `hex`, `status` (`approved` | `provisional` | `pending`) and `role`.

| Key | Hex | Status |
|---|---|---|
| `midnight` | `#17324D` | approved (brief) |
| `cobalt` | `#2447D8` | approved (brief) |
| `jade` | `#0F766E` | approved (brief) |
| `amber` | `#FFB86B` | approved (brief) |
| `cloud` | `#F5F7FA` | approved (brief) |
| `graphite` | `#171923` | approved (brief) |
| `white` | `#FFFFFF` | approved (surface) |
| `cobaltHover` | `#1F3FCC` | provisional |
| `cobaltPressed` | `#1A34B0` | provisional |
| `jadeHover` | `#0D6B63` | provisional |
| `jadePressed` | `#0A5550` | provisional |
| `amberHover` | `#FFA94F` | provisional |
| `amberPressed` | `#F59E45` | provisional |
| `slate600` | `#475467` | approved (brief, secondary text) |
| `slate500` | `#667085` | provisional (control border, light) |
| `slate200` | `#D9DEE7` | provisional (decorative divider, light) |
| `slate100` | `#E8ECF2` | provisional (disabled fill, light) |
| `slate700` | `#5B6578` | provisional (disabled text, light) |
| `darkBg` | `#101521` | approved (brief) |
| `darkSurface` | `#1B2434` | approved (brief) |
| `darkRaised` | `#263247` | approved (brief) |
| `darkText2` | `#B8C2D3` | approved (brief) |
| `darkLink` | `#AFC0FF` | approved (brief) |
| `darkControlBorder` | `#8C9AB5` | provisional |
| `darkDivider` | `#2B3A55` | provisional (decorative; also dark disabled fill) |
| `darkDisabledText` | `#AAB6CB` | provisional |
| `scrimLight` | `#17324D` at alpha 0.70 (hero text) and 0.85 (panel) | approved (brief midnight; alpha from v5 measurement) |
| `scrimDark` | `#101521` at alpha 0.70 (hero) and 0.85 (panel) | approved (brief dark bg; alpha from v5 measurement) |
| `warningLight` | `#9A5B00` | **pending owner decision** (adjusted in v5 for colour-vision separation) |
| `errorLight` | `#A4161A` | **pending owner decision** |
| `successDark` | `#3FCFB4` | **pending owner decision** |
| `errorDark` | `#FF8A80` | **pending owner decision** |

Retired and removed from `palette.ts`: `brandPurple` `#512584`, `brandOrange` `#FF5738`, `darkBackground` `#2B1248`, `darkSurface` `#3B1B63`, `orangeInk` `#1A0B2E`.

---

## B2. Semantic tokens (`tokens.ts`)

`ColourTheme` interface, new and changed keys:

| Key | Light | Dark | Change |
|---|---|---|---|
| `background` | cloud | darkBg | value change |
| `surface` | white | darkSurface | value change |
| `raised` | white (no step) | darkRaised | NEW (light uses surface) |
| `text` | graphite | cloud | value change |
| `textSecondary` | slate600 | darkText2 | RENAMED from `textMuted` |
| `textInverse` | white | graphite | value change (dark inverse is graphite, used on amber fills and cloud surfaces) |
| `primary` | cobalt | cobalt | value change (primary action) |
| `primaryHover` | cobaltHover | cobaltHover | NEW |
| `primaryPressed` | cobaltPressed | cobaltPressed | NEW |
| `onPrimary` | white | white | value change |
| `secondary` | jade | jade | NEW (replaces purple-as-primary role) |
| `secondaryHover` | jadeHover | jadeHover | NEW |
| `secondaryPressed` | jadePressed | jadePressed | NEW |
| `onSecondary` | white | white | NEW |
| `accent` | amber | amber | value change; fill only on light |
| `accentHover` / `accentPressed` | amberHover / amberPressed | amberHover / amberPressed | NEW |
| `onAccent` | graphite | graphite | NEW (replaces `onHighlight`) |
| `link` | cobalt | darkLink | value change |
| `linkHover` | cobaltHover | `#D2DCFF` (measured: 13.40 bg, 11.44 surface, 9.46 raised) | NEW |
| `textOnBrand` | cloud | cloud | NEW (text on midnight band) |
| `brandBand` | midnight | midnight | NEW (light header and footer only) |
| `border` | slate200 | darkDivider | value change; decorative only |
| `controlBorder` | slate500 | darkControlBorder | NEW (control boundary, 3:1) |
| `focus` | cobalt | darkLink | value change; cobalt not used on dark |
| `disabledFill` | slate100 | darkDivider | NEW |
| `disabledText` | slate700 | darkDisabledText | NEW |
| `success` | jade | successDark | value change (dark pending) |
| `info` | cobalt | darkLink | value change |
| `warning` | warningLight | accent (amber) | value change (pending for light) |
| `error` | errorLight | errorDark | value change (pending) |
| `onImage` | cloud | cloud | NEW: text over photography (cloud or white only) |
| `onImageSecondary` | not defined | not defined | NEW: intentionally absent; secondary text over images is NOT PERMITTED at 0.70 scrim |
| `scrimHero` | scrimLight at 0.70 | scrimDark at 0.70 | NEW (overlay token, alpha is a separate token) |
| `scrimPanel` | scrimLight at 0.85 | scrimDark at 0.85 | NEW (any text, including secondary) |
| `linkTextDecoration.inline` | underline (1px) | underline (1px) | NEW: approved exception, inline links only |
| `linkTextDecoration.navigation` | none | none | NEW: navigation and button links |
| `linkWeight.inline` | 700 | 700 | NEW |
| `linkWeight.navigation` | 600 | 600 | NEW |
| `linkHoverUnderlineWidth` | 2px | 2px | NEW: inline hover |

Removed keys: `linkOnSurface` (links no longer need a separate white on dark surface; `darkLink` passes on all three dark surfaces), `highlight` and `onHighlight` (replaced by `accent` and `onAccent`), `textMuted` (renamed).

Note on `linkHover` dark: `#D2DCFF` is measured on all three dark surfaces and passes. Link weights: inline 700, navigation 600. Hover adds a hover-only underline (not permanent); the base stylesheet keeps `text-decoration: none`.

---

## B3. Tokens unchanged

Font stack, type scale (with `bodyLarge` renamed `lead`), spacing, sizing, radius, focus ring width and offset, shadow levels, breakpoints and layout, as already approved. Dark elevation uses surface steps (owner decision carried over).

---

## B4. CSS output (`css.ts`)

No change to the generator logic. The names change as follows:

- `--color-primary` stays; the value is cobalt.
- New: `--color-primary-hover`, `--color-primary-pressed`, `--color-secondary`, `--color-secondary-hover`, `--color-secondary-pressed`, `--color-on-secondary`, `--color-accent-hover`, `--color-accent-pressed`, `--color-on-accent`, `--color-raised`, `--color-text-secondary`, `--color-control-border`, `--color-disabled-fill`, `--color-disabled-text`, `--color-brand-band`, `--color-text-on-brand`, `--color-link-hover`.
- Removed: `--color-text-muted`, `--color-link-on-surface`, `--color-highlight`, `--color-on-highlight`.

Required base rules (new, mandatory): `a { text-decoration: none; }` in the base stylesheet, so links are never underlined by accident. Inline links use the class `link-inline` with `font-weight: 700; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px`, and hover `text-decoration-thickness: 2px`. Navigation links use `font-weight: 600` with no underline. Arrow glyphs are never used as a substitute for inline-link distinction.

Output blocks remain: `:root` light, `@media (prefers-color-scheme: dark)` guarded by `:root:not([data-theme="light"])`, and `:root[data-theme="dark"]`.

---

## B5. Index (`index.ts`)

Re-export the same public names. Remove exports for `brandPurple`, `brandOrange`, `orangeInk`, `darkBackground`, `darkSurface`. The exported names change to the new palette keys above.

---

## B6. Tests (`test/design-tokens.test.ts`)

Replace, do not weaken:

1. **Brand drift check.** Currently compares package hexes with `packages/ui/src/tokens.css`. After migration it would fail until the live website token file is migrated. Migration must therefore be sequenced: either (a) the drift check moves to a new, approved website migration step, or (b) the check is temporarily scoped to the package until the website migration is approved. Option (a) is recommended. This is an owner decision.
2. **Approved set.** Expect exactly the six brief colours plus white as approved primitives.
3. **Retired set.** Assert that `#512584`, `#FF5738`, `#2B1248`, `#3B1B63`, `#1A0B2E` do not appear in any theme or palette value.
4. **Contrast pairs.** Replace the purple and orange pairs with every pair in `docs/35-accessibility-verification.md`, with exact ratios to two decimal places (not rounded to one decimal).
5. **Dark and light usage.** Assert: no jade text on dark; no amber text or border on light surface; cobalt not used as dark focus; `controlBorder` on dark passes 3:1 on bg, surface and raised.
6. **Underline rule.** Assert underline appears only in the `link-inline` rule (approved exception).
7. **Disabled.** Assert `disabledText` on `disabledFill` is at least 4.5:1 in both themes.
8. **Pending decisions.** Tests for `warningLight`, `errorLight`, `successDark`, `errorDark` are marked as pending and must not assert final values until the owner decides.
9. **Overlay checks.** Assert the composite of `scrimHero` at 0.70 over pure white gives cloud text at least 4.5:1 (expected 4.77:1) and white text at least 4.5:1 (expected 5.12:1). Assert `onImageSecondary` is not defined.
10. **Link rules.** Assert the base CSS sets `text-decoration: none` on links; assert `link-inline` sets `underline` with weight 700; assert navigation links use weight 600 and no underline; assert buttons never receive `underline`.
11. **Colour-vision check.** Add a test that runs the indicative CVD check on the status set once the owner decides. Until then it is skipped with a visible reason.

Test count: the current 69 tests change. Expected count is to be reported after implementation, not estimated here.

---

## B7. Superseded references (required changes, not edited in this task)

Each row is a location that still holds the purple and orange palette or its retired values. None is edited in this specification task. Each must change in the migration step indicated.

| # | File | Lines (grep) | What it holds | Action |
|---|---|---|---|---|
| 1 | `packages/design-tokens/src/palette.ts` | 21-26 | Purple, orange, dark background, dark surface, orange ink | Replace (section 1) |
| 2 | `packages/design-tokens/src/tokens.ts` | 44, 48-60, 67, 75-84, 88 | Purple and orange theme values; `#C9B4E8` info tint | Replace (sections 2, 4) |
| 3 | `packages/design-tokens/test/design-tokens.test.ts` | 71-149 | Purple and orange assertions and contrast values | Replace (section 6) |
| 4 | `packages/design-tokens/README.md` | 23, 25, 39, 48 | Describes purple and orange as approved | Rewrite |
| 5 | `packages/ui/src/tokens.css` | 7-16, 29-36, 42-51, 57-66 | Live website: purple and orange values and comments | Migrate in a separate, approved website step (not this task) |
| 6 | `docs/09-brand-identity.md` | 100-102 (and the "Update 12 Nov 2026" section) | Purple and orange as the current palette | Add a new dated update recording v4 as proposed; keep the old text labelled superseded |
| 7 | master GO blueprint (outside the repository) | 772-800 (section 12.2 to 12.4), 779, 795, 1319 (item 15) | Purple and orange tables and restrictions | Replaced by this task (backup taken first) |
| 8 | earlier design-token spec revision 2 (outside the repository) | 41 matches | Superseded revision 2 | Labelled superseded (already noted) |
| 9 | earlier design-token spec revisions 3 and 4 (outside the repository) | 39 matches | Superseded revision 3 | Labelled superseded |
| 10 | first blueprint draft (outside the repository) | 0 matches | Navy and teal (superseded earlier) | No palette hex change required; labelled superseded |

Note: the repository documentation files (`docs/09`, `packages/ui/src/tokens.css`) are the live brand record and the live website. They are not edited in this task. The website remains on the purple and orange palette until a separate approved migration.

---

## B8. Owner decisions blocking implementation

1. Warning and error hues (`warningLight` `#9A5B00`, `errorLight`, and the dark pair). Colour-vision separation measured: light minimum ΔE 13.6, dark minimum ΔE 16.3 (indicative).
2. Dark success text `#3FCFB4`.
3. Dark control ring `controlBorder` `#8C9AB5`, or a lighter cobalt.
4. Link cue: semibold 600 only, or add an icon.
5. Disabled values.
6. Hover and pressed values, and the unmeasured dark link hover `#D2DCFF`.
7. Sequence of the drift check (test 1 in section 6) with the website migration.
8. Inter primary SIL OFL file check before bundling.
9. Human colour-vision review.
10. Inter licence verification (see `docs/37-typography-licence.md`): OFL.txt and LICENSE.txt downloaded directly, SHA-256 recorded, notices verified verbatim.

---

## B9. Exact implementation migration sequence (after explicit approval only)

Each step ends with a passing test run and a recorded result. No step starts before the previous one is approved.

1. **Owner approval** of brand identity v5.2, accessibility report v5.2, this token specification, the platform coverage audit and every decision in section 8.
2. **Licence gate.** Download `OFL.txt` and Inter `LICENSE.txt` directly, record SHA-256 values and confirm the copyright notice. Bundling is blocked until this step passes.
3. **Failing tests first.** Update `packages/design-tokens/test/design-tokens.test.ts` with the complete contrast matrix (120 rows) and the new rules. Expect failures against the current purple and orange values.
4. **Primitives.** Replace `palette.ts` brand and derived values with the six brand colours, the derived values, scrims and the approved semantic colours. Retired values removed.
5. **Semantic tokens.** Update `tokens.ts` (light and dark mappings, new keys listed in section 2, removed keys listed in section 2).
6. **CSS generator.** Update `css.ts` names, add the base link rules and the `link-inline` class output. No change to the three output blocks.
7. **Public exports.** Update `index.ts` exports to the new keys.
8. **README.** Rewrite `packages/design-tokens/README.md` to describe v5.2 values and the link exception.
9. **Local verification.** Run the design-token tests and the full unit suite on `feature/design-tokens`. Record counts. Commit locally only when the owner asks.
10. **Website migration (separate approval).** Migrate `packages/ui/src/tokens.css` and `docs/09-brand-identity.md` with screenshots at 360, 768, 1024 and 1280 px in both themes. This is not part of the package migration.
11. **Platform specifications.** Android and iOS token exports from the same source, only after step 10 is approved. No React shell, Android or iOS build starts before steps 1 to 10 are approved.

No step has been performed by this specification.

## B10. Expected token exports (`packages/design-tokens/src/index.ts`, after approval)

Public names expected after migration. Each name is a stable contract for web, Android and iOS consumers.

| Export | Kind | Contents |
|---|---|---|
| `palette` | object | Six brand primitives (`midnight`, `cobalt`, `jade`, `amber`, `cloud`, `graphite`), white, derived hover and pressed shades, slate neutrals, dark surfaces, scrim colours and the pending status values (each with `hex`, `status`, `role`) |
| `lightTheme`, `darkTheme` | `ColourTheme` | Semantic keys in section B2 (background, surface, raised, text, textSecondary, primary and hover and pressed, secondary and hover and pressed, accent and hover and pressed, link and hover, controlBorder, focus, disabledFill, disabledText, success, info, warning, error, onImage, scrimHero, scrimPanel, border) |
| `linkTypography` | object | `inline` (weight 700, underline) and `navigation` (weight 600, no underline), with hover underline width |
| `overlay` | object | Scrim colour and alpha for hero (0.70) and panel (0.85), per theme |
| `fontFamily`, `typeScale`, `spacing`, `sizing`, `radius`, `focusRing`, `shadow`, `breakpoints`, `layout` | unchanged | As approved in v4 and unchanged in v5.2 |
| `cssVariables()` | function | Emits `:root` light, `prefers-color-scheme` dark, and `[data-theme="dark"]`, plus base link rules and the `link-inline` class |
| `contrastRatio`, `meetsContrast` | functions | Existing WCAG functions, unchanged |
| `blendOverBackground` | function (new) | Gamma-encoded sRGB alpha blend, used by the overlay tests; must match browser compositing |

Removed exports: `brandPurple`, `brandOrange`, `orangeInk`, `darkBackground`, `darkSurface`, `highlight`, `onHighlight`, `linkOnSurface`, `textMuted`.

## B11. Cross-platform consumption requirements

1. **Single source.** The token package is the only source. Values are not copied by hand into platform code.
2. **Web.** Consumes `cssVariables()` output. `packages/ui/src/tokens.css` is replaced by generated output only after the website migration is approved.
3. **Android.** Consumes a generated JSON export (new build step, not yet created) that emits Compose colour roles for light and dark schemes with the same role names. No hand-typed hex values.
4. **iOS.** Consumes the same JSON export, generating asset-catalogue colours with Any and Dark appearances and the same role names.
5. **Parity test.** After the JSON export exists, a test must confirm that every role present in web output is present in Android and iOS output with an identical hex value.
6. **No new runtime dependencies.** The token package remains dependency-free. Any build tooling is a separate, approved step.
7. **Typography.** Inter is consumed only after the licence gate (section B12) passes. Until then, platform code uses the system font stack defined in the token package.

## B12. Gaps and items outside this repository (must be decided or completed)

| # | Item | Where | Status |
|---|---|---|---|
| 1 | Master GO blueprint (scratchpad planning document, about 136 KB) has no repository location | outside repository | Owner decision: keep it outside, or add it under `docs/` |
| 2 | Logo wordmark and app icon | `brand/logo/go-wordmark-midnight.svg`, `brand/logo/go-app-icon.svg`, `apps/web/src/img/go-wordmark-midnight.svg` | Migrated to midnight and amber on the branch. Provisional artwork: replace after the logo decision and master artwork (docs/09, section 4) |
| 3 | Website styles | `packages/ui/src/tokens.css`, `apps/web/src/styles.css`, `apps/web/src/js/app.js` | Migrated on the branch (step 10 implemented; visual review by a human still required) |
| 4 | Generated website build contains old values | `apps/web/dist/` | Regenerated by the build; contains no retired value |
| 5 | Notification templates | `packages/notify/src/render.ts`, `packages/notify/test/notify.test.ts` | Migrated on the branch to v5.2 colours |
| 6 | Inter licence (primary OFL text and Inter copyright notice) | `docs/37-typography-licence.md` | Blocked; bundling not permitted |
| 7 | Real licensed photography review | not in repository | Required before production imagery |
| 8 | Warning and error hues require owner approval as additional tokens | Part A, section 8 | Pending |
| 9 | Human colour-vision, screen-reader, keyboard and dark-mode device review | `docs/35-accessibility-verification.md`, `docs/36-platform-coverage.md` | Pending |
| 10 | Inline-link underline exception requires formal owner and product acceptance | Part A, section 5 and docs/35 | Pending |
