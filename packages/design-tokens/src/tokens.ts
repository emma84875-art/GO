// GO design tokens. One source for the responsive website, Android and iOS. Framework-independent.
//
// Status of each group is stated in its comment:
//   APPROVED    recorded as approved by the owner in the repository docs (docs/09-brand-identity.md).
//   PROVISIONAL recorded as provisional in the repository docs, awaiting owner approval.
//   PROPOSED    written for this package from the blueprint. Not yet approved. Review before launch.
//
// Units: all lengths are plain numbers in CSS pixels (density-independent points on mobile). Platform
// generators convert them. Durations are not included in this milestone.

import { palette } from './palette.ts';

// ---------------------------------------------------------------------------------------------------------
// Colour themes
// ---------------------------------------------------------------------------------------------------------

export interface ColourTheme {
  readonly background: string;
  readonly surface: string;
  readonly text: string;
  readonly textOnSurface: string;
  readonly textMuted: string;
  readonly textInverse: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly link: string;
  readonly linkOnSurface: string;
  readonly accent: string;
  readonly highlight: string;
  readonly onHighlight: string;
  readonly border: string;
  readonly focus: string;
  readonly success: string;
  readonly warning: string;
  readonly error: string;
  readonly info: string;
}

// Values match packages/ui/src/tokens.css (owner palette decision, 12 Nov 2026). Status colours PROPOSED.
//
// Usage rules enforced by the tests:
//   - text, link and textMuted are always measured against the background or surface they sit on.
//   - accent and highlight are never used as text on light backgrounds.
//   - primary-on-light is purple. On dark, the primary control is orange with dark ink on it.
export const lightTheme: ColourTheme = {
  background: palette.white.hex,
  surface: palette.white.hex,
  text: palette.brandPurple.hex,
  textOnSurface: palette.brandPurple.hex,
  textMuted: palette.brandPurple.hex,
  textInverse: palette.white.hex,
  primary: palette.brandPurple.hex,
  onPrimary: palette.white.hex,
  link: palette.brandPurple.hex,
  linkOnSurface: palette.brandPurple.hex,
  accent: palette.brandOrange.hex,
  highlight: palette.brandOrange.hex,
  onHighlight: palette.orangeInk.hex,
  border: palette.brandPurple.hex,
  focus: palette.brandPurple.hex,
  success: '#1E6B3A', // PROPOSED: darker green for text on white (to be approved)
  warning: '#8A5A00', // PROPOSED: darker amber for text on white (to be approved)
  error: '#B3261E', // PROPOSED: darker red for text on white (to be approved)
  info: palette.brandPurple.hex,
};

// Dark theme: DERIVED shades are PROVISIONAL (docs/09). Orange is used for text and controls because purple
// fails on dark backgrounds (1.52:1 on the dark background).
export const darkTheme: ColourTheme = {
  background: palette.darkBackground.hex,
  surface: palette.darkSurface.hex,
  text: palette.white.hex,
  textOnSurface: palette.white.hex,
  textMuted: '#D9CCE8', // PROPOSED: light lavender for secondary text on dark (to be measured in tests)
  textInverse: palette.orangeInk.hex,
  primary: palette.brandOrange.hex,
  onPrimary: palette.orangeInk.hex,
  link: palette.brandOrange.hex,
  linkOnSurface: palette.white.hex, // orange on dark surface is 4.38:1, below AA for text, so links on surfaces are white and underlined
  accent: palette.brandOrange.hex,
  highlight: palette.brandPurple.hex,
  onHighlight: palette.white.hex,
  border: palette.brandOrange.hex,
  focus: palette.brandOrange.hex,
  success: '#7FD39A', // PROPOSED: light green for text on dark (to be measured)
  warning: '#FFC873', // PROPOSED: light amber for text on dark (to be measured)
  error: '#FF8A80', // PROPOSED: light red for text on dark (to be measured)
  info: '#C9B4E8', // PROPOSED: light purple tint for text on dark (to be measured)
};

export const themes = { light: lightTheme, dark: darkTheme } as const;
export type ThemeName = keyof typeof themes;

// ---------------------------------------------------------------------------------------------------------
// Typography. APPROVED: Inter with system fallbacks (docs/09). The size scale is PROPOSED.
// ---------------------------------------------------------------------------------------------------------

export const fontFamily = {
  sans: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
} as const;

export interface TextStyle {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontWeight: 400 | 500 | 600;
}

// PROPOSED scale (px, with line heights). Bold is avoided for body copy: 600 is the strongest weight used.
export const typeScale = {
  caption: { fontSize: 12, lineHeight: 16, fontWeight: 400 },
  bodySmall: { fontSize: 14, lineHeight: 20, fontWeight: 400 },
  body: { fontSize: 16, lineHeight: 24, fontWeight: 400 },
  bodyLarge: { fontSize: 18, lineHeight: 28, fontWeight: 400 },
  titleSmall: { fontSize: 20, lineHeight: 28, fontWeight: 600 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: 600 },
  headline: { fontSize: 30, lineHeight: 38, fontWeight: 600 },
  display: { fontSize: 36, lineHeight: 44, fontWeight: 600 },
  displayLarge: { fontSize: 48, lineHeight: 56, fontWeight: 600 },
} as const satisfies Record<string, TextStyle>;

export type TypeStyleName = keyof typeof typeScale;

// Prices, times and booking references use tabular figures so columns line up. Platforms apply this with
// font-variant-numeric on the web and the matching font feature on mobile.
export const numerals = { variant: 'tabular-nums' } as const;

export const weights = { regular: 400, medium: 500, semibold: 600 } as const;

// ---------------------------------------------------------------------------------------------------------
// Spacing, sizing and layout. PROPOSED (4 px base, from the blueprint). The 16 px side gutter is already used
// by the web app (docs/21), so it is kept here.
// ---------------------------------------------------------------------------------------------------------

export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 24,
  6: 32,
  7: 48,
  8: 64,
} as const;

export type SpaceStep = keyof typeof spacing;

export const sizing = {
  // WCAG 2.2 target size (AA) is 24 px; mobile guidance is 44 px. GO uses 44 px for every tappable control.
  minTouchTarget: 44,
  controlHeight: { small: 36, medium: 44, large: 52 },
  icon: { small: 16, medium: 20, large: 24 },
  maxContentWidth: 1200,
  minViewportWidth: 360,
} as const;

// IN REPOSITORY, NOT SEPARATELY APPROVED: 6, 12 and 20 px match packages/ui/src/tokens.css. Owner approval
// of radii is still outstanding. The pill value is PROPOSED.
export const radius = {
  small: 6,
  medium: 12,
  large: 20,
  pill: 999,
} as const;

export const focusRing = {
  width: 2,
  offset: 2,
} as const;

export interface ShadowToken {
  readonly offsetY: number;
  readonly blur: number;
  readonly opacity: number;
}

// PROPOSED: three subtle levels. Shadows are black with an opacity. On dark surfaces the same values apply.
export const shadow = {
  level1: { offsetY: 1, blur: 2, opacity: 0.08 },
  level2: { offsetY: 4, blur: 12, opacity: 0.12 },
  level3: { offsetY: 8, blur: 24, opacity: 0.16 },
} as const satisfies Record<string, ShadowToken>;

// PROPOSED breakpoints (from the blueprint). Width in CSS pixels, applied as min-width for web layouts.
export const breakpoints = {
  small: 360,
  tablet: 768,
  laptop: 1024,
  desktop: 1280,
} as const;

// PROPOSED layout conventions. Columns and gutters are the same for every product page.
export const layout = {
  columns: { mobile: 4, tablet: 8, desktop: 12 },
  gutter: { mobile: 16, tablet: 24, desktop: 32 },
  maxContentWidth: 1200,
  navigation: {
    webTopBarHeight: 64,
    mobileTabBarHeight: 56,
  },
} as const;

// Every token group in one object, for generators and the tests.
export const tokens = {
  palette,
  themes,
  fontFamily,
  typeScale,
  weights,
  numerals,
  spacing,
  sizing,
  radius,
  focusRing,
  shadow,
  breakpoints,
  layout,
} as const;
