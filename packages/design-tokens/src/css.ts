// Generates CSS custom properties from the tokens, so the web can consume the same values as mobile.
// Pure string generation, with no DOM or framework dependency. Nothing in the live website imports this
// module yet: the website keeps using packages/ui/src/tokens.css until its replacement is approved.

import { lightTheme, darkTheme, spacing, radius, shadow, typeScale, fontFamily, focusRing, sizing } from './tokens.ts';

function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function declarations(prefix: string, values: object, unit = ''): string[] {
  return Object.entries(values).map(([key, value]) => {
    const v = typeof value === 'number' && unit ? `${value}${unit}` : String(value);
    return `  --${prefix}-${kebab(key)}: ${v};`;
  });
}

function shadowValue(s: { offsetY: number; blur: number; opacity: number }): string {
  return `0 ${s.offsetY}px ${s.blur}px rgba(0, 0, 0, ${s.opacity})`;
}

// Light and dark colour blocks. Dark is applied under the same selectors the existing site uses:
// the operating-system preference, with an explicit data-theme attribute overriding it.
export function cssVariables(): string {
  const light = declarations('color', lightTheme).join('\n');
  const dark = declarations('color', darkTheme).join('\n');

  const shared: string[] = [
    ...declarations('space', spacing, 'px'),
    ...declarations('radius', radius, 'px'),
    ...Object.entries(shadow).map(([k, v]) => `  --shadow-${kebab(k)}: ${shadowValue(v)};`),
    `  --font-sans: ${fontFamily.sans};`,
    `  --focus-width: ${focusRing.width}px;`,
    `  --focus-offset: ${focusRing.offset}px;`,
    `  --touch-target: ${sizing.minTouchTarget}px;`,
    ...Object.entries(typeScale).flatMap(([k, v]) => [
      `  --type-${kebab(k)}-size: ${v.fontSize}px;`,
      `  --type-${kebab(k)}-line: ${v.lineHeight}px;`,
      `  --type-${kebab(k)}-weight: ${v.fontWeight};`,
    ]),
  ];

  return [
    '/* Generated from packages/design-tokens. Do not edit by hand. */',
    ':root {',
    ...shared,
    '}',
    ':root,',
    ':root[data-theme="light"] {',
    '  color-scheme: light;',
    light,
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root:not([data-theme="light"]) {',
    '    color-scheme: dark;',
    dark.split('\n').map((l) => `  ${l}`).join('\n'),
    '  }',
    '}',
    ':root[data-theme="dark"] {',
    '  color-scheme: dark;',
    dark,
    '}',
    '',
  ].join('\n');
}
