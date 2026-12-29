// GO design tokens (v5.2). One source for the responsive website, Android and iOS. Framework-independent.
//
// Status of each group is stated in its comment:
//   APPROVED    recorded in the owner brief and the repository docs (docs/09, docs/34).
//   PROVISIONAL derived or measured values awaiting owner approval (docs/34, section 8).
//
// Units: all lengths are plain numbers in CSS pixels (density-independent points on mobile).

import { palette } from './palette.ts';

// ---------------------------------------------------------------------------------------------------------
// Colour themes
// ---------------------------------------------------------------------------------------------------------

export interface ColourTheme {
  readonly background: string;
  readonly surface: string;
  readonly raised: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly textInverse: string;
  readonly link: string;
  readonly linkHover: string;
  readonly primary: string;
  readonly primaryHover: string;
  readonly primaryPressed: string;
  readonly onPrimary: string;
  readonly secondary: string;
  readonly secondaryHover: string;
  readonly secondaryPressed: string;
  readonly onSecondary: string;
  readonly accent: string;
  readonly accentHover: string;
  readonly accentPressed: string;
  readonly onAccent: string;
  readonly brandBand: string;
  readonly onBrandBand: string;
  readonly border: string;
  readonly controlBorder: string;
  readonly focus: string;
  readonly disabledFill: string;
  readonly disabledText: string;
  readonly success: string;
  readonly info: string;
  readonly warning: string;
  readonly error: string;
}

// Light theme: Cloud page, white surfaces, Graphite text. Midnight is the primary action colour (v5.2 update).
export const lightTheme: ColourTheme = {
  background: palette.cloud.hex,
  surface: palette.white.hex,
  raised: palette.white.hex,
  text: palette.graphite.hex,
  textSecondary: palette.slate600.hex,
  textInverse: palette.white.hex,
  link: palette.midnight.hex,
  linkHover: palette.midnightPressed.hex,
  primary: palette.midnight.hex,
  primaryHover: palette.midnightHover.hex,
  primaryPressed: palette.midnightPressed.hex,
  onPrimary: palette.white.hex,
  secondary: palette.jade.hex,
  secondaryHover: palette.jadeHover.hex,
  secondaryPressed: palette.jadePressed.hex,
  onSecondary: palette.white.hex,
  accent: palette.amber.hex,
  accentHover: palette.amberHover.hex,
  accentPressed: palette.amberPressed.hex,
  onAccent: palette.graphite.hex,
  brandBand: palette.midnight.hex,
  onBrandBand: palette.white.hex,
  border: palette.slate200.hex,
  controlBorder: palette.slate500.hex,
  focus: palette.midnight.hex,
  disabledFill: palette.slate100.hex,
  disabledText: palette.slate700.hex,
  success: palette.jade.hex,
  info: palette.midnight.hex,
  warning: palette.warningLight.hex,
  error: palette.errorLight.hex,
};

// Dark theme: near-black blue page, raised surfaces by steps (not shadows). Midnight and cobalt are not used for text or focus here.
export const darkTheme: ColourTheme = {
  background: palette.darkBackground.hex,
  surface: palette.darkSurface.hex,
  raised: palette.darkRaised.hex,
  text: palette.cloud.hex,
  textSecondary: palette.darkText2.hex,
  textInverse: palette.graphite.hex,
  link: palette.cloud.hex,
  linkHover: palette.white.hex,
  primary: palette.cloud.hex,
  primaryHover: palette.white.hex,
  primaryPressed: palette.slate200.hex,
  onPrimary: palette.graphite.hex,
  secondary: palette.jade.hex,
  secondaryHover: palette.jadeHover.hex,
  secondaryPressed: palette.jadePressed.hex,
  onSecondary: palette.white.hex,
  accent: palette.amber.hex,
  accentHover: palette.amberHover.hex,
  accentPressed: palette.amberPressed.hex,
  onAccent: palette.graphite.hex,
  brandBand: palette.darkSurface.hex,
  onBrandBand: palette.cloud.hex,
  border: palette.darkDivider.hex,
  controlBorder: palette.darkControlBorder.hex,
  focus: palette.cloud.hex,
  disabledFill: palette.darkDivider.hex,
  disabledText: palette.darkDisabledText.hex,
  success: palette.successDark.hex,
  info: palette.cloud.hex,
  warning: palette.warningDark.hex,
  error: palette.errorDark.hex,
};

export const themes = { light: lightTheme, dark: darkTheme } as const;
export type ThemeName = keyof typeof themes;

// ---------------------------------------------------------------------------------------------------------
// Typography. APPROVED: Inter with system fallbacks. Inter's licence is not yet verified verbatim (docs/37).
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
  lead: { fontSize: 18, lineHeight: 28, fontWeight: 400 },
  titleSmall: { fontSize: 20, lineHeight: 28, fontWeight: 600 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: 600 },
  headline: { fontSize: 30, lineHeight: 38, fontWeight: 600 },
  display: { fontSize: 36, lineHeight: 44, fontWeight: 600 },
  displayLarge: { fontSize: 48, lineHeight: 56, fontWeight: 600 },
} as const satisfies Record<string, TextStyle>;

export type TypeStyleName = keyof typeof typeScale;

// Prices, times and booking references use tabular figures so columns line up.
export const numerals = { variant: 'tabular-nums' } as const;

export const weights = { regular: 400, medium: 500, semibold: 600 } as const;

// Links: inline links are weight 700 with a permanent underline; navigation links are weight 600 with no underline.
export const linkStyle = {
  inlineWeight: 700,
  navigationWeight: 600,
  inlineUnderlineWidth: 1,
  inlineUnderlineOffset: 3,
  hoverUnderlineWidth: 2,
} as const;

// ---------------------------------------------------------------------------------------------------------
// Spacing, sizing and layout. 4 px base. The 16 px side gutter is kept by the web app.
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
  // WCAG 2.2 target size (AA) is 24 px; GO uses 44 px for every tappable control.
  minTouchTarget: 44,
  controlHeight: { small: 36, medium: 44, large: 52 },
  icon: { small: 16, medium: 20, large: 24 },
  maxContentWidth: 1200,
  minViewportWidth: 360,
} as const;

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

// Shadows are used only for floating menus and dialogs. Elevation elsewhere is shown by surface steps.
export const shadow = {
  level1: { offsetY: 1, blur: 2, opacity: 0.08 },
  level2: { offsetY: 4, blur: 12, opacity: 0.12 },
  level3: { offsetY: 8, blur: 24, opacity: 0.16 },
} as const satisfies Record<string, ShadowToken>;

// Width in CSS pixels, applied as min-width for web layouts.
export const breakpoints = {
  small: 360,
  tablet: 768,
  laptop: 1024,
  desktop: 1280,
} as const;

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
  linkStyle,
  spacing,
  sizing,
  radius,
  focusRing,
  shadow,
  breakpoints,
  layout,
} as const;
