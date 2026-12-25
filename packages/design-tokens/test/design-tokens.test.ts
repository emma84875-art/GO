import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  palette,
  lightTheme,
  darkTheme,
  contrastRatio,
  meetsContrast,
  relativeLuminance,
  spacing,
  radius,
  shadow,
  sizing,
  breakpoints,
  layout,
  typeScale,
  cssVariables,
  type ColourTheme,
} from '../src/index.ts';

const HEX = /^#[0-9A-F]{6}$/;

// Pairs the theme relies on. Each is measured, not assumed.
type Pair = { name: string; fg: string; bg: string; use: 'text' | 'large-text' | 'non-text' };

function textPairs(theme: ColourTheme, label: string): Pair[] {
  return [
    { name: `${label} text on background`, fg: theme.text, bg: theme.background, use: 'text' },
    { name: `${label} text on surface`, fg: theme.textOnSurface, bg: theme.surface, use: 'text' },
    { name: `${label} muted text on background`, fg: theme.textMuted, bg: theme.background, use: 'text' },
    { name: `${label} muted text on surface`, fg: theme.textMuted, bg: theme.surface, use: 'text' },
    { name: `${label} link on background`, fg: theme.link, bg: theme.background, use: 'text' },
    { name: `${label} link on surface`, fg: theme.linkOnSurface, bg: theme.surface, use: 'text' },
    { name: `${label} label on primary`, fg: theme.onPrimary, bg: theme.primary, use: 'text' },
    { name: `${label} label on highlight`, fg: theme.onHighlight, bg: theme.highlight, use: 'text' },
    { name: `${label} inverse text on primary`, fg: theme.textInverse, bg: theme.primary, use: 'text' },
    { name: `${label} success text on surface`, fg: theme.success, bg: theme.surface, use: 'text' },
    { name: `${label} warning text on surface`, fg: theme.warning, bg: theme.surface, use: 'text' },
    { name: `${label} error text on surface`, fg: theme.error, bg: theme.surface, use: 'text' },
    { name: `${label} info text on surface`, fg: theme.info, bg: theme.surface, use: 'text' },
    { name: `${label} success text on background`, fg: theme.success, bg: theme.background, use: 'text' },
    { name: `${label} warning text on background`, fg: theme.warning, bg: theme.background, use: 'text' },
    { name: `${label} error text on background`, fg: theme.error, bg: theme.background, use: 'text' },
    { name: `${label} info text on background`, fg: theme.info, bg: theme.background, use: 'text' },
  ];
}

function nonTextPairs(theme: ColourTheme, label: string): Pair[] {
  return [
    { name: `${label} focus ring on background`, fg: theme.focus, bg: theme.background, use: 'non-text' },
    { name: `${label} focus ring on surface`, fg: theme.focus, bg: theme.surface, use: 'non-text' },
    { name: `${label} border on background`, fg: theme.border, bg: theme.background, use: 'non-text' },
    { name: `${label} border on surface`, fg: theme.border, bg: theme.surface, use: 'non-text' },
    { name: `${label} primary control on background`, fg: theme.primary, bg: theme.background, use: 'non-text' },
    { name: `${label} accent on background`, fg: theme.accent, bg: theme.background, use: 'non-text' },
  ];
}

describe('palette', () => {
  test('every swatch is a valid uppercase hex colour', () => {
    for (const [name, swatch] of Object.entries(palette)) {
      assert.match(swatch.hex, HEX, `${name} must be #RRGGBB`);
    }
  });

  test('approved brand colours match the repository theme file (no drift)', () => {
    const css = readFileSync(fileURLToPath(new URL('../../ui/src/tokens.css', import.meta.url)), 'utf8');
    for (const hex of [palette.brandPurple.hex, palette.brandOrange.hex, palette.white.hex]) {
      assert.match(css, new RegExp(hex, 'i'), `packages/ui/src/tokens.css must contain ${hex}`);
    }
    for (const hex of [palette.darkBackground.hex, palette.darkSurface.hex, palette.orangeInk.hex]) {
      assert.match(css, new RegExp(hex, 'i'), `provisional ${hex} must match packages/ui/src/tokens.css`);
    }
  });

  test('approved and provisional status is recorded for every swatch', () => {
    const approved = Object.values(palette).filter((s) => s.status === 'approved').map((s) => s.hex);
    assert.deepEqual(approved.sort(), ['#512584', '#FF5738', '#FFFFFF'].sort());
  });
});

describe('contrast calculation', () => {
  test('black on white is 21:1 and identical colours are 1:1', () => {
    assert.equal(contrastRatio('#000000', '#FFFFFF'), 21);
    assert.equal(contrastRatio('#512584', '#512584'), 1);
  });

  test('relative luminance of white is 1 and of black is 0', () => {
    assert.equal(relativeLuminance('#FFFFFF'), 1);
    assert.equal(relativeLuminance('#000000'), 0);
  });

  test('ratio is symmetric', () => {
    assert.equal(contrastRatio('#512584', '#FFFFFF'), contrastRatio('#FFFFFF', '#512584'));
  });

  test('documented ratios match the calculation (docs/09 and tokens.css)', () => {
    assert.equal(contrastRatio(palette.brandPurple.hex, palette.white.hex), 10.78);
    assert.equal(contrastRatio(palette.white.hex, palette.brandOrange.hex), 3.15);
    assert.equal(contrastRatio(palette.orangeInk.hex, palette.brandOrange.hex), 5.9);
    assert.equal(contrastRatio(palette.brandOrange.hex, palette.darkBackground.hex), 5.2);
    assert.equal(contrastRatio(palette.brandOrange.hex, palette.darkSurface.hex), 4.38);
    assert.equal(contrastRatio(palette.brandPurple.hex, palette.darkBackground.hex), 1.52);
  });

  test('meetsContrast applies the WCAG thresholds', () => {
    assert.equal(meetsContrast('#777777', '#FFFFFF', 'text'), false); // 4.48:1, just below AA
    assert.equal(meetsContrast('#767676', '#FFFFFF', 'text'), true); // 4.54:1
    assert.equal(meetsContrast(palette.white.hex, palette.brandOrange.hex, 'text'), false); // 3.15:1 fails text
    assert.equal(meetsContrast(palette.white.hex, palette.brandOrange.hex, 'non-text'), true);
  });

  test('invalid colour strings are rejected', () => {
    assert.throws(() => contrastRatio('#fff', '#000000'), /must be an uppercase/);
  });
});

describe('light theme contrast', () => {
  for (const pair of [...textPairs(lightTheme, 'light'), ...nonTextPairs(lightTheme, 'light')]) {
    test(pair.name, () => {
      const ratio = contrastRatio(pair.fg, pair.bg);
      assert.ok(
        meetsContrast(pair.fg, pair.bg, pair.use),
        `${pair.name}: ${pair.fg} on ${pair.bg} is ${ratio}:1, below the ${pair.use} threshold`,
      );
    });
  }
});

describe('dark theme contrast', () => {
  for (const pair of [...textPairs(darkTheme, 'dark'), ...nonTextPairs(darkTheme, 'dark')]) {
    test(pair.name, () => {
      const ratio = contrastRatio(pair.fg, pair.bg);
      assert.ok(
        meetsContrast(pair.fg, pair.bg, pair.use),
        `${pair.name}: ${pair.fg} on ${pair.bg} is ${ratio}:1, below the ${pair.use} threshold`,
      );
    });
  }
});

describe('usage rules', () => {
  test('purple is never used as text or a control on the dark theme', () => {
    const purple = palette.brandPurple.hex;
    for (const key of ['text', 'textOnSurface', 'textMuted', 'link', 'linkOnSurface', 'primary', 'focus'] as const) {
      assert.notEqual(darkTheme[key], purple, `dark ${key} must not be purple`);
    }
  });

  test('orange is never used for text on light backgrounds', () => {
    const orange = palette.brandOrange.hex;
    for (const key of ['text', 'textOnSurface', 'textMuted', 'link', 'linkOnSurface'] as const) {
      assert.notEqual(lightTheme[key], orange, `light ${key} must not be orange`);
    }
  });

  test('orange is never used as text on a dark surface', () => {
    assert.notEqual(darkTheme.linkOnSurface, palette.brandOrange.hex);
  });

  test('light and dark themes define exactly the same tokens (cross-platform parity)', () => {
    assert.deepEqual(Object.keys(lightTheme).sort(), Object.keys(darkTheme).sort());
  });

  test('every theme value is a valid colour', () => {
    for (const theme of [lightTheme, darkTheme]) {
      for (const value of Object.values(theme)) {
        assert.match(value, HEX);
      }
    }
  });
});

describe('scales and sizes', () => {
  test('spacing is a 4 px base scale and strictly increasing', () => {
    const values = Object.values(spacing);
    assert.deepEqual(values, [0, 4, 8, 12, 16, 24, 32, 48, 64]);
    for (let i = 1; i < values.length; i++) assert.ok(values[i]! > values[i - 1]!);
  });

  test('radii and shadows are defined', () => {
    assert.deepEqual(Object.values(radius), [6, 12, 20, 999]);
    assert.equal(Object.keys(shadow).length, 3);
  });

  test('tappable controls meet the 44 px minimum target', () => {
    assert.ok(sizing.minTouchTarget >= 44);
    assert.ok(sizing.controlHeight.small >= 36);
    assert.ok(sizing.controlHeight.medium >= sizing.minTouchTarget);
  });

  test('breakpoints are ascending and the smallest matches the 360 px target', () => {
    const values = Object.values(breakpoints);
    assert.deepEqual(values, [360, 768, 1024, 1280]);
    for (let i = 1; i < values.length; i++) assert.ok(values[i]! > values[i - 1]!);
    assert.equal(sizing.minViewportWidth, breakpoints.small);
  });

  test('layout uses the 16 px mobile gutter and 4, 8, 12 column grids', () => {
    assert.equal(layout.gutter.mobile, 16);
    assert.deepEqual(layout.columns, { mobile: 4, tablet: 8, desktop: 12 });
    assert.equal(layout.maxContentWidth, sizing.maxContentWidth);
  });

  test('body copy is never heavier than semibold and line heights are at least the font size', () => {
    for (const [name, style] of Object.entries(typeScale)) {
      assert.ok(style.lineHeight >= style.fontSize, `${name} line height must be at least the font size`);
      assert.ok([400, 500, 600].includes(style.fontWeight), `${name} weight must be 400, 500 or 600`);
    }
    assert.equal(typeScale.body.fontWeight, 400);
  });
});

describe('CSS output', () => {
  const css = cssVariables();

  test('defines the light, dark and OS-preference selectors', () => {
    assert.match(css, /:root,\n:root\[data-theme="light"\]/);
    assert.match(css, /@media \(prefers-color-scheme: dark\)/);
    assert.match(css, /:root:not\(\[data-theme="light"\]\)/);
    assert.match(css, /:root\[data-theme="dark"\]/);
  });

  test('emits colour, spacing, radius, shadow and type variables', () => {
    assert.match(css, /--color-primary: #512584;/);
    assert.match(css, /--color-highlight: #FF5738;/);
    assert.match(css, /--space-4: 16px;/);
    assert.match(css, /--radius-medium: 12px;/);
    assert.match(css, /--shadow-level2: 0 4px 12px rgba\(0, 0, 0, 0.12\);/);
    assert.match(css, /--type-body-size: 16px;/);
    assert.match(css, /--touch-target: 44px;/);
  });

  test('no undefined or NaN values leak into the output', () => {
    assert.doesNotMatch(css, /undefined|NaN/);
  });
});
