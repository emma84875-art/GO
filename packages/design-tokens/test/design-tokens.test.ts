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
  linkStyle,
  cssVariables,
  type ColourTheme,
} from '../src/index.ts';

const HEX = /^#[0-9A-F]{6}$/;

// Superseded values. None may appear in the palette, the themes or the live website tokens.
const RETIRED = [
  '#512584', // purple (12 Nov 2026 identity)
  '#FF5738', // orange
  '#2B1248', // purple dark background
  '#3B1B63', // purple dark surface
  '#1A0B2E', // orange ink
  '#142B3D', // navy (earlier identity)
  '#006B64', // deep teal
  '#72D6C8', // sea glass
  '#B68D5D', // champagne
  '#F6F7F5', // porcelain
];

type Pair = { name: string; fg: string; bg: string; use: 'text' | 'non-text' };

function textPairs(theme: ColourTheme, label: string): Pair[] {
  const on = (fgKey: keyof ColourTheme, bgKey: keyof ColourTheme, name: string): Pair => ({
    name: `${label} ${name}`,
    fg: theme[fgKey],
    bg: theme[bgKey],
    use: 'text',
  });
  return [
    on('text', 'background', 'text on background'),
    on('text', 'surface', 'text on surface'),
    on('text', 'raised', 'text on raised surface'),
    on('textSecondary', 'background', 'secondary text on background'),
    on('textSecondary', 'surface', 'secondary text on surface'),
    on('textSecondary', 'raised', 'secondary text on raised surface'),
    on('link', 'background', 'link on background'),
    on('link', 'surface', 'link on surface'),
    on('link', 'raised', 'link on raised surface'),
    on('linkHover', 'surface', 'link hover on surface'),
    on('onPrimary', 'primary', 'label on primary'),
    on('onPrimary', 'primaryHover', 'label on primary hover'),
    on('onPrimary', 'primaryPressed', 'label on primary pressed'),
    on('onSecondary', 'secondary', 'label on secondary'),
    on('onSecondary', 'secondaryHover', 'label on secondary hover'),
    on('onSecondary', 'secondaryPressed', 'label on secondary pressed'),
    on('onAccent', 'accent', 'label on accent'),
    on('onAccent', 'accentHover', 'label on accent hover'),
    on('onAccent', 'accentPressed', 'label on accent pressed'),
    on('onBrandBand', 'brandBand', 'text on brand band'),
    on('success', 'surface', 'success text on surface'),
    on('success', 'background', 'success text on background'),
    on('info', 'surface', 'info text on surface'),
    on('info', 'background', 'info text on background'),
    on('warning', 'surface', 'warning text on surface'),
    on('warning', 'background', 'warning text on background'),
    on('error', 'surface', 'error text on surface'),
    on('error', 'background', 'error text on background'),
    on('disabledText', 'disabledFill', 'disabled text on disabled fill'),
  ];
}

function nonTextPairs(theme: ColourTheme, label: string): Pair[] {
  return [
    { name: `${label} focus on background`, fg: theme.focus, bg: theme.background, use: 'non-text' },
    { name: `${label} focus on surface`, fg: theme.focus, bg: theme.surface, use: 'non-text' },
    { name: `${label} control border on background`, fg: theme.controlBorder, bg: theme.background, use: 'non-text' },
    { name: `${label} control border on surface`, fg: theme.controlBorder, bg: theme.surface, use: 'non-text' },
    { name: `${label} control border on raised surface`, fg: theme.controlBorder, bg: theme.raised, use: 'non-text' },
  ];
}

describe('palette', () => {
  test('every swatch is a valid uppercase hex colour', () => {
    for (const [name, swatch] of Object.entries(palette)) {
      assert.match(swatch.hex, HEX, `${name} must be #RRGGBB`);
    }
  });

  test('the six brand colours are exactly the v5.2 values', () => {
    assert.equal(palette.midnight.hex, '#17324D');
    assert.equal(palette.cobalt.hex, '#2447D8');
    assert.equal(palette.jade.hex, '#0F766E');
    assert.equal(palette.amber.hex, '#FFB86B');
    assert.equal(palette.cloud.hex, '#F5F7FA');
    assert.equal(palette.graphite.hex, '#171923');
  });

  test('no retired purple, orange, navy or teal value remains in the palette', () => {
    const values = Object.values(palette).map((s) => s.hex);
    for (const hex of RETIRED) assert.ok(!values.includes(hex), `${hex} is retired`);
  });

  test('the white and approved status values carry approved status', () => {
    assert.equal(palette.white.status, 'approved');
    assert.equal(palette.warningLight.status, 'approved');
    assert.equal(palette.errorLight.status, 'approved');
    assert.equal(palette.successDark.status, 'approved');
    assert.equal(palette.errorDark.status, 'approved');
  });
});

describe('contrast calculation', () => {
  test('black on white is 21:1 and identical colours are 1:1', () => {
    assert.equal(contrastRatio('#000000', '#FFFFFF'), 21);
    assert.equal(contrastRatio('#2447D8', '#2447D8'), 1);
  });

  test('relative luminance of white is 1 and of black is 0', () => {
    assert.equal(relativeLuminance('#FFFFFF'), 1);
    assert.equal(relativeLuminance('#000000'), 0);
  });

  test('ratio is symmetric', () => {
    assert.equal(contrastRatio('#2447D8', '#FFFFFF'), contrastRatio('#FFFFFF', '#2447D8'));
  });

  test('documented ratios hold (docs/34 section 4)', () => {
    assert.ok(contrastRatio(palette.cobalt.hex, palette.white.hex) >= 7.0); // 7.08
    assert.ok(contrastRatio(palette.graphite.hex, palette.amber.hex) >= 10.0); // 10.27
    assert.ok(contrastRatio(palette.amber.hex, palette.white.hex) < 3.0); // 1.70: amber is never text on white
    assert.ok(contrastRatio(palette.cobalt.hex, palette.darkBackground.hex) < 3.0); // cobalt fails as dark boundary
  });

  test('meetsContrast applies the WCAG thresholds', () => {
    assert.equal(meetsContrast('#777777', '#FFFFFF', 'text'), false); // 4.48:1, just below AA
    assert.equal(meetsContrast('#767676', '#FFFFFF', 'text'), true); // 4.54:1
    assert.equal(meetsContrast(palette.amber.hex, palette.white.hex, 'non-text'), false);
  });

  test('invalid colour strings are rejected', () => {
    assert.throws(() => contrastRatio('#fff', '#000000'), /must be an uppercase/);
  });
});

describe('light theme contrast', () => {
  for (const pair of [...textPairs(lightTheme, 'light'), ...nonTextPairs(lightTheme, 'light')]) {
    test(pair.name, () => {
      assert.ok(
        meetsContrast(pair.fg, pair.bg, pair.use),
        `${pair.name}: ${pair.fg} on ${pair.bg} is ${contrastRatio(pair.fg, pair.bg)}:1, below the ${pair.use} threshold`,
      );
    });
  }
});

describe('dark theme contrast', () => {
  for (const pair of [...textPairs(darkTheme, 'dark'), ...nonTextPairs(darkTheme, 'dark')]) {
    test(pair.name, () => {
      assert.ok(
        meetsContrast(pair.fg, pair.bg, pair.use),
        `${pair.name}: ${pair.fg} on ${pair.bg} is ${contrastRatio(pair.fg, pair.bg)}:1, below the ${pair.use} threshold`,
      );
    });
  }
});

describe('usage rules', () => {
  test('cobalt is never used as text or focus on the dark theme', () => {
    const cobalt = palette.cobalt.hex;
    for (const key of ['text', 'textSecondary', 'link', 'linkHover', 'focus', 'onBrandBand'] as const) {
      assert.notEqual(darkTheme[key], cobalt, `dark ${key} must not be cobalt`);
    }
  });

  test('amber is never used for text or borders on the light theme', () => {
    const amber = palette.amber.hex;
    for (const key of ['text', 'textSecondary', 'link', 'linkHover', 'border', 'controlBorder', 'focus'] as const) {
      assert.notEqual(lightTheme[key], amber, `light ${key} must not be amber`);
    }
  });

  test('light warning text is the darker #9A5B00, not amber', () => {
    assert.equal(lightTheme.warning, '#9A5B00');
  });

  test('light and dark themes define exactly the same tokens (cross-platform parity)', () => {
    assert.deepEqual(Object.keys(lightTheme).sort(), Object.keys(darkTheme).sort());
  });

  test('every theme value is a valid colour and none is a retired value', () => {
    for (const theme of [lightTheme, darkTheme]) {
      for (const value of Object.values(theme)) {
        assert.match(value, HEX);
        assert.ok(!RETIRED.includes(value), `${value} is retired`);
      }
    }
  });

  test('link weights follow docs/34: inline 700 with underline, navigation 600 without', () => {
    assert.equal(linkStyle.inlineWeight, 700);
    assert.equal(linkStyle.navigationWeight, 600);
    assert.equal(linkStyle.inlineUnderlineWidth, 1);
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

  test('emits v5.2 colour, spacing, radius, shadow and type variables', () => {
    assert.match(css, /--color-primary: #2447D8;/);
    assert.match(css, /--color-accent: #FFB86B;/);
    assert.match(css, /--color-brand-band: #17324D;/);
    assert.match(css, /--space-4: 16px;/);
    assert.match(css, /--radius-medium: 12px;/);
    assert.match(css, /--shadow-level2: 0 4px 12px rgba\(0, 0, 0, 0.12\);/);
    assert.match(css, /--type-body-size: 16px;/);
    assert.match(css, /--touch-target: 44px;/);
  });

  test('emits no retired colour', () => {
    for (const hex of RETIRED) assert.doesNotMatch(css, new RegExp(hex, 'i'));
  });

  test('no undefined or NaN values leak into the output', () => {
    assert.doesNotMatch(css, /undefined|NaN/);
  });
});

describe('website token file (packages/ui/src/tokens.css) matches the package', () => {
  const css = readFileSync(fileURLToPath(new URL('../../ui/src/tokens.css', import.meta.url)), 'utf8');
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

  test('every light and dark colour token is declared with the package value', () => {
    for (const key of Object.keys(lightTheme) as (keyof ColourTheme)[]) {
      const name = `--color-${kebab(key)}`;
      assert.ok(css.includes(`${name}: ${lightTheme[key]};`), `light ${name} must be ${lightTheme[key]}`);
      assert.ok(css.includes(`${name}: ${darkTheme[key]};`), `dark ${name} must be ${darkTheme[key]}`);
    }
  });

  test('the website file contains no retired colour', () => {
    for (const hex of RETIRED) assert.doesNotMatch(css, new RegExp(hex, 'i'));
  });
});
