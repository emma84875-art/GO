# @go/design-tokens

The single source of GO's visual foundations for the responsive website, Android and iOS. It is plain
TypeScript with no framework dependency: no React, React Native or Expo is imported or installed.

Status: milestone 1 (foundations only). Nothing in the live website uses this package yet. The website
keeps using `packages/ui/src/tokens.css` until its replacement passes feature and regression testing.

**Identity status (v5.2).** The definitive GO palette is Midnight `#17324D`, Cobalt `#2447D8`, Jade `#0F766E`,
Warm Amber `#FFB86B`, Cloud White `#F5F7FA` and Graphite `#171923`, specified in `docs/34-design-system-specification.md`.
**Implementation status.** The values in this package now implement the v5.2 palette, and the same values are used
by the live website (`packages/ui/src/tokens.css`), the notification templates and the travel illustrations. A test
in `test/design-tokens.test.ts` fails if the website token file drifts from this package. The purple and orange
entries described below are historical only; they are not active and must not be reintroduced.

## What it contains

| Module | Contents |
|---|---|
| `src/palette.ts` | Brand swatches, each marked `approved` or `provisional`, with its role. |
| `src/tokens.ts` | Light and dark colour themes, type scale, spacing, sizing, radii, focus ring, shadows, breakpoints, layout. |
| `src/contrast.ts` | WCAG 2.x contrast ratio and threshold checks, with no dependencies. |
| `src/css.ts` | Generates CSS custom properties, including light, dark and operating-system preference selectors. |
| `test/design-tokens.test.ts` | 69 tests: palette integrity, drift check against the repository theme file, every text and control pair measured, usage rules, scale rules, CSS output. |

## Status of each value

Every group is labelled in its source comment:

- **SUPERSEDED (was approved on 12 Nov 2026; not active).** Brand Purple `#512584`, Brand Orange `#FF5738`, White `#FFFFFF` (owner decision, 12 Nov 2026, recorded in `docs/09-brand-identity.md`). Inter typeface with system fallbacks (`docs/09`, line 22).
- **IN REPOSITORY, NOT SEPARATELY APPROVED.** Radii 6, 12 and 20 px, matching `packages/ui/src/tokens.css`.
- **SUPERSEDED (provisional; not active).** Dark background `#2B1248`, dark surface `#3B1B63`, ink on orange `#1A0B2E`. Recorded as provisional in the same document, awaiting owner approval.
- **PROPOSED.** Type scale, spacing scale, sizing, pill radius, shadows, breakpoints, layout grid, muted text on dark, and the status colours. Written from the blueprint and not yet approved.

## Accessibility rules

Every colour pair the themes use is measured in the tests against these thresholds:

- Normal text: 4.5:1 (WCAG 1.4.3).
- Large text: 3:1.
- Non-text UI and focus indicators: 3:1 (WCAG 1.4.11).

Usage rules, enforced by the tests:

- Cobalt is never text, a link or a focus ring on the dark theme. Dark links and focus use `#AFC0FF`.
- Amber is never text or a boundary on the light theme. Light warning text is the darker `#9A5B00`.
- Labels on amber use Graphite `#171923` (10.27:1). Labels on cobalt and jade use white.
- Light and dark themes define the same token names, so a component written against one works against the other.

## Using it

```ts
import { lightTheme, darkTheme, typeScale, spacing, cssVariables } from '@go/design-tokens';

const primary = lightTheme.primary; // '#2447D8' (Cobalt)
const bodyStyle = typeScale.body;   // { fontSize: 16, lineHeight: 24, fontWeight: 400 }
const css = cssVariables();         // CSS custom properties, for a future build step
```

Values are plain numbers in CSS pixels. Mobile generators convert them to density-independent points.

## Running the tests

```
node --test --disable-warning=ExperimentalWarning packages/design-tokens/test/design-tokens.test.ts
```

The same file is part of the root `npm run test:unit` list.

## Not included in this milestone

- Motion durations and easing (blueprint section 12.6).
- Platform generators for Swift and Kotlin.
- Web components or React components (the website shell is a separate, later step).
- Dark-mode values for the status colours beyond those measured in the tests.

## Open design decisions

1. Approve or amend the derived dark background, dark surface and ink colours.
2. Choose the muted text colour on dark (`#D9CCE8` is a proposal).
3. Choose status colours for light and dark themes. Those in the file are proposals and pass the measured thresholds.
4. Decide whether purple-filled controls on the dark background need an extra orange or white edge, since purple against the dark background is 1.52:1 for non-text contrast.
5. Confirm the type scale, spacing scale, radii, shadow levels, breakpoints and layout grid.
6. Confirm the Inter licence for bundling in mobile apps.
