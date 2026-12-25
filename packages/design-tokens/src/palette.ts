// GO brand palette. Framework-independent: plain values only, no React, React Native or Expo imports.
//
// Source of approval:
//   - Brand Purple, Brand Orange and White: owner decision of 12 Nov 2026, sampled from the GO artwork
//     (docs/09-brand-identity.md, section "Update 12 Nov 2026"). These match packages/ui/src/tokens.css.
//   - Derived shades (dark background, dark surface, ink on orange): marked PROVISIONAL in the same update.
//     They stay provisional until the owner approves them. The status field below records this for every entry.
//
// Colours are written as uppercase #RRGGBB strings so they can be used on the web, in React Native
// StyleSheet values and in Swift or Kotlin generators without conversion.

export type ApprovalStatus = 'approved' | 'provisional';

export interface Swatch {
  readonly hex: string;
  readonly status: ApprovalStatus;
  readonly role: string;
}

export const palette = {
  brandPurple: { hex: '#512584', status: 'approved', role: 'Primary brand colour: fills, text on light, links on light' },
  brandOrange: { hex: '#FF5738', status: 'approved', role: 'Signature accent: fills on dark, non-text highlights on light' },
  white: { hex: '#FFFFFF', status: 'approved', role: 'Light background and surface, text on purple' },
  darkBackground: { hex: '#2B1248', status: 'provisional', role: 'Dark theme page background' },
  darkSurface: { hex: '#3B1B63', status: 'provisional', role: 'Dark theme cards and panels' },
  orangeInk: { hex: '#1A0B2E', status: 'provisional', role: 'Text and icons placed on brand orange' },
} as const satisfies Record<string, Swatch>;

export type PaletteName = keyof typeof palette;
