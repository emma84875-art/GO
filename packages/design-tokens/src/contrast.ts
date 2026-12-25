// WCAG 2.x contrast calculation, with no dependencies. Used by the token tests so every text and control
// pair in the theme is measured, not assumed.
//
// Thresholds (WCAG 2.2, success criteria 1.4.3 and 1.4.11):
//   - Normal text: 4.5:1 minimum (AA).
//   - Large text (18.66px bold or 24px regular and larger): 3:1 minimum.
//   - Non-text contrast for UI components and focus indicators: 3:1 minimum.

const HEX = /^#[0-9A-F]{6}$/;

export function parseHex(hex: string): [number, number, number] {
  if (!HEX.test(hex)) {
    throw new Error(`Colour must be an uppercase #RRGGBB string, got "${hex}".`);
  }
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function channelToLinear(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(channelToLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Returns the contrast ratio between two colours, from 1 to 21, rounded to two decimals as printed in docs.
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export const AA_NORMAL_TEXT = 4.5;
export const AA_LARGE_TEXT = 3;
export const AA_NON_TEXT = 3;

export type ContrastUse = 'text' | 'large-text' | 'non-text';

export function minimumRatio(use: ContrastUse): number {
  switch (use) {
    case 'text':
      return AA_NORMAL_TEXT;
    case 'large-text':
      return AA_LARGE_TEXT;
    case 'non-text':
      return AA_NON_TEXT;
  }
}

export function meetsContrast(foreground: string, background: string, use: ContrastUse): boolean {
  return contrastRatio(foreground, background) >= minimumRatio(use);
}
