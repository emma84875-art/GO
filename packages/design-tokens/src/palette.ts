// GO brand palette (v5.2, definitive). Framework-independent: plain values only, no React, React Native or Expo imports.
//
// Source of approval:
//   - The six brand colours (Midnight Blue, Cobalt, Jade, Warm Amber, Cloud White, Graphite) and the surface white:
//     owner brief, recorded in docs/09-brand-identity.md and docs/34-design-system-specification.md.
//   - Warning, error and dark success and info values: approved by the owner in the implementation brief.
//   - Hover, pressed, disabled and dark surface values: PROVISIONAL until the owner approves them (docs/34, section 8).
//
// The purple and orange identity (#512584, #FF5738, #2B1248, #3B1B63, #1A0B2E) is superseded and must not appear here.
// Colours are uppercase #RRGGBB strings so they can be used on the web and in native generators without conversion.

export type ApprovalStatus = 'approved' | 'provisional';

export interface Swatch {
  readonly hex: string;
  readonly status: ApprovalStatus;
  readonly role: string;
}

export const palette = {
  midnight: { hex: '#17324D', status: 'approved', role: 'Brand foundation: logo, brand bands, hero overlays' },
  cobalt: { hex: '#2447D8', status: 'approved', role: 'Primary action, links, focus. The main conversion colour' },
  jade: { hex: '#0F766E', status: 'approved', role: 'Secondary action and positive states' },
  amber: { hex: '#FFB86B', status: 'approved', role: 'Restrained highlight. Fill only on light, never text on white' },
  cloud: { hex: '#F5F7FA', status: 'approved', role: 'Light page background and primary text on dark' },
  graphite: { hex: '#171923', status: 'approved', role: 'Primary text on light and labels on amber' },
  white: { hex: '#FFFFFF', status: 'approved', role: 'Light surface and text on cobalt, jade and midnight' },

  cobaltHover: { hex: '#1F3FCC', status: 'provisional', role: 'Cobalt hover fill and light link hover' },
  midnightHover: { hex: '#22415F', status: 'provisional', role: 'Midnight hover fill for primary actions and links (v5.2 update)' },
  midnightPressed: { hex: '#0F2439', status: 'provisional', role: 'Midnight pressed fill and link hover (v5.2 update)' },
  cobaltPressed: { hex: '#1A34B0', status: 'provisional', role: 'Cobalt pressed fill' },
  jadeHover: { hex: '#0D6B63', status: 'provisional', role: 'Jade hover fill' },
  jadePressed: { hex: '#0A5550', status: 'provisional', role: 'Jade pressed fill' },
  amberHover: { hex: '#FFA94F', status: 'provisional', role: 'Amber hover fill' },
  amberPressed: { hex: '#F59E45', status: 'provisional', role: 'Amber pressed fill' },
  slate600: { hex: '#475467', status: 'approved', role: 'Secondary text on light' },
  slate500: { hex: '#667085', status: 'provisional', role: 'Input and control boundary on light' },
  slate200: { hex: '#D9DEE7', status: 'provisional', role: 'Decorative divider on light' },
  slate100: { hex: '#E8ECF2', status: 'provisional', role: 'Disabled fill on light' },
  slate700: { hex: '#5B6578', status: 'provisional', role: 'Disabled text on light' },

  darkBackground: { hex: '#101521', status: 'approved', role: 'Dark page background' },
  darkSurface: { hex: '#1B2434', status: 'approved', role: 'Dark cards and panels' },
  darkRaised: { hex: '#263247', status: 'approved', role: 'Dark menus, dialogs and selected cards' },
  darkText2: { hex: '#B8C2D3', status: 'approved', role: 'Secondary text on dark' },
  darkLink: { hex: '#AFC0FF', status: 'approved', role: 'Links and focus on dark' },
  darkLinkHover: { hex: '#D2DCFF', status: 'provisional', role: 'Link hover on dark (measured)' },
  darkControlBorder: { hex: '#8C9AB5', status: 'approved', role: 'Non-text control ring on dark' },
  darkDivider: { hex: '#2B3A55', status: 'provisional', role: 'Decorative divider and disabled fill on dark' },
  darkDisabledText: { hex: '#AAB6CB', status: 'provisional', role: 'Disabled text on dark' },

  successDark: { hex: '#3FCFB4', status: 'approved', role: 'Success text and icon on dark' },
  infoDark: { hex: '#AFC0FF', status: 'approved', role: 'Information text and icon on dark' },
  warningLight: { hex: '#9A5B00', status: 'approved', role: 'Warning text and icon on light (colour-vision separated)' },
  errorLight: { hex: '#A4161A', status: 'approved', role: 'Error text and icon on light' },
  warningDark: { hex: '#FFB86B', status: 'approved', role: 'Warning text and icon on dark' },
  errorDark: { hex: '#FF8A80', status: 'approved', role: 'Error text and icon on dark' },
} as const satisfies Record<string, Swatch>;

export type PaletteName = keyof typeof palette;
