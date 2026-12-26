# GO accessibility verification (v5.2)

Status: definitive verification record for the approved palette. Specification and verification only. Synthetic plates and review renders are not stored in the repository; results are recorded here.

Status: specification for owner review (final handover v5.2). Supersedes `GO-accessibility-report-v4.md`. Nothing in the repository was changed.

Method. Every ratio below was calculated by one read-only script that imports the existing `contrastRatio` function in `packages/design-tokens/src/contrast.ts` (WCAG 2.x relative luminance). Photography overlays were blended in gamma-encoded sRGB, which is how browsers composite alpha. Thresholds: normal text 4.5:1; large text and non-text (focus rings, control boundaries, icons that carry meaning) 3:1. Disabled controls are exempt under WCAG 1.4.3 and 1.4.11 and are reported for information. "NOT PERMITTED" marks a pair that fails for a use the design forbids.

Colour-vision limits. Simulation uses Machado et al. 2009 at severity 1.0 for protanopia, deuteranopia and tritanopia, applied to linearised sRGB (an assumption). Separation uses CIE76 ΔE, which is indicative; the working threshold is 10. Simulation cannot replace review by people with colour-vision deficiency.

Visual link test. Rendered in a browser with `text-decoration: none` applied (browsers underline links by default, so the reset is a required CSS rule). Review renders (test pages and screenshots) are not stored in the repository; their results are recorded here.

---

## 1. Summary

- Every required text pair for the approved palette passes in both themes, with the exceptions listed in section 2.
- Five pairs are intentionally not used: amber as text or edge on white, jade as text on dark (all surfaces), and secondary grey text over photographs. They are marked NOT PERMITTED in the matrix.
- Unringed cobalt as a boundary, focus or indicator fails on every dark surface. The fix is a 1px `#8C9AB5` control ring, or `#AFC0FF` for indicators.
- Colour alone does not distinguish links from body text (all combinations fail 3:1). Inline links use weight 700 with a permanent underline (approved exception to the no-underline rule), which meets WCAG 1.4.1 as a non-colour cue. Navigation links use weight 600 without underline (section 5).
- Warning and error hues were finalised in this version. The light warning changed from `#7A4B00` to `#9A5B00` to pass colour-vision separation; it still passes text contrast.
- Status meaning is always carried by icon and text label, never by colour alone.
- Photography overlays: cloud or white text on a midnight scrim at 0.70 alpha passes over a pure white photograph (4.77:1 and 5.12:1). Secondary text over photographs fails at 0.70 and passes only at 0.85 on a panel.

---

## 2. Complete contrast matrix

Rows are numbered for reference. "Required" is the WCAG threshold applied.

| # | Theme | Element | Foreground | Background | Ratio | Result |
|---|---|---|---|---|---|---|
| 1 | Light | Primary text on page | `#171923` | `#F5F7FA` | 16.31:1 | PASS (4.5:1) |
| 2 | Light | Secondary text on page | `#475467` | `#F5F7FA` | 7.16:1 | PASS (4.5:1) |
| 3 | Light | Placeholder (secondary) on page | `#475467` | `#F5F7FA` | 7.16:1 | PASS (4.5:1) |
| 4 | Light | Input label (primary) on page | `#171923` | `#F5F7FA` | 16.31:1 | PASS (4.5:1) |
| 5 | Light | Link text (cobalt) on page | `#2447D8` | `#F5F7FA` | 6.59:1 | PASS (4.5:1) |
| 6 | Light | Input boundary #667085 on page | `#667085` | `#F5F7FA` | 4.64:1 | PASS (3:1) |
| 7 | Light | Focus ring (cobalt) on page | `#2447D8` | `#F5F7FA` | 6.59:1 | PASS (3:1) |
| 8 | Light | Selected nav indicator (cobalt) on page | `#2447D8` | `#F5F7FA` | 6.59:1 | PASS (3:1) |
| 9 | Light | Card edge decorative #D9DEE7 on page | `#D9DEE7` | `#F5F7FA` | 1.26:1 | Decorative (no requirement) |
| 10 | Light | Primary text on surface | `#171923` | `#FFFFFF` | 17.50:1 | PASS (4.5:1) |
| 11 | Light | Secondary text on surface | `#475467` | `#FFFFFF` | 7.69:1 | PASS (4.5:1) |
| 12 | Light | Placeholder (secondary) on surface | `#475467` | `#FFFFFF` | 7.69:1 | PASS (4.5:1) |
| 13 | Light | Input label (primary) on surface | `#171923` | `#FFFFFF` | 17.50:1 | PASS (4.5:1) |
| 14 | Light | Link text (cobalt) on surface | `#2447D8` | `#FFFFFF` | 7.08:1 | PASS (4.5:1) |
| 15 | Light | Input boundary #667085 on surface | `#667085` | `#FFFFFF` | 4.97:1 | PASS (3:1) |
| 16 | Light | Focus ring (cobalt) on surface | `#2447D8` | `#FFFFFF` | 7.08:1 | PASS (3:1) |
| 17 | Light | Selected nav indicator (cobalt) on surface | `#2447D8` | `#FFFFFF` | 7.08:1 | PASS (3:1) |
| 18 | Light | Card edge decorative #D9DEE7 on surface | `#D9DEE7` | `#FFFFFF` | 1.35:1 | Decorative (no requirement) |
| 19 | Light | Card surface white vs page cloud (boundary decorative; text on card covered above) | `#FFFFFF` | `#F5F7FA` | 1.07:1 | Decorative (no requirement) |
| 20 | Light | Primary button label white on cobalt | `#FFFFFF` | `#2447D8` | 7.08:1 | PASS (4.5:1) |
| 21 | Light | Primary button hover label white on cobalt hover | `#FFFFFF` | `#1F3FCC` | 7.95:1 | PASS (4.5:1) |
| 22 | Light | Primary button pressed label white on cobalt pressed | `#FFFFFF` | `#1A34B0` | 9.71:1 | PASS (4.5:1) |
| 23 | Light | Primary button edge cobalt vs page | `#2447D8` | `#F5F7FA` | 6.59:1 | PASS (3:1) |
| 24 | Light | Secondary button label white on jade | `#FFFFFF` | `#0F766E` | 5.47:1 | PASS (4.5:1) |
| 25 | Light | Secondary button hover label white on jade hover | `#FFFFFF` | `#0D6B63` | 6.36:1 | PASS (4.5:1) |
| 26 | Light | Secondary button pressed label white on jade pressed | `#FFFFFF` | `#0A5550` | 8.65:1 | PASS (4.5:1) |
| 27 | Light | Secondary button edge jade vs page | `#0F766E` | `#F5F7FA` | 5.10:1 | PASS (3:1) |
| 28 | Light | Highlight (amber fill) label graphite | `#171923` | `#FFB86B` | 10.27:1 | PASS (4.5:1) |
| 29 | Light | Highlight hover label graphite | `#171923` | `#FFA94F` | 9.20:1 | PASS (4.5:1) |
| 30 | Light | Highlight pressed label graphite | `#171923` | `#F59E45` | 8.22:1 | PASS (4.5:1) |
| 31 | Light | Amber as text on white | `#FFB86B` | `#FFFFFF` | 1.70:1 | Fails: NOT PERMITTED for this use |
| 32 | Light | Amber as edge or icon on white | `#FFB86B` | `#FFFFFF` | 1.70:1 | Fails: NOT PERMITTED for this use |
| 33 | Light | Disabled label on disabled fill | `#5B6578` | `#E8ECF2` | 4.95:1 | Exempt (reported) |
| 34 | Light | Disabled label on white | `#5B6578` | `#FFFFFF` | 5.87:1 | Exempt (reported) |
| 35 | Light | Loading spinner (cobalt) on white | `#2447D8` | `#FFFFFF` | 7.08:1 | PASS (3:1) |
| 36 | Light | Brand band: cloud text on midnight | `#F5F7FA` | `#17324D` | 12.23:1 | PASS (4.5:1) |
| 37 | Light | Brand band: white text on midnight | `#FFFFFF` | `#17324D` | 13.13:1 | PASS (4.5:1) |
| 38 | Light | Status success (jade) text on white | `#0F766E` | `#FFFFFF` | 5.47:1 | PASS (4.5:1) |
| 39 | Light | Status success (jade) text on page | `#0F766E` | `#F5F7FA` | 5.10:1 | PASS (4.5:1) |
| 40 | Light | Status success icon on white | `#0F766E` | `#FFFFFF` | 5.47:1 | PASS (3:1) |
| 41 | Light | Status info (cobalt) text on white | `#2447D8` | `#FFFFFF` | 7.08:1 | PASS (4.5:1) |
| 42 | Light | Status info (cobalt) text on page | `#2447D8` | `#F5F7FA` | 6.59:1 | PASS (4.5:1) |
| 43 | Light | Status warning (#9A5B00) text on white | `#9A5B00` | `#FFFFFF` | 5.43:1 | PASS (4.5:1) |
| 44 | Light | Status warning (#9A5B00) text on page | `#9A5B00` | `#F5F7FA` | 5.06:1 | PASS (4.5:1) |
| 45 | Light | Status warning icon on white | `#9A5B00` | `#FFFFFF` | 5.43:1 | PASS (3:1) |
| 46 | Light | Status error (#A4161A) text on white | `#A4161A` | `#FFFFFF` | 7.75:1 | PASS (4.5:1) |
| 47 | Light | Status error (#A4161A) text on page | `#A4161A` | `#F5F7FA` | 7.23:1 | PASS (4.5:1) |
| 48 | Light | Status error icon on white | `#A4161A` | `#FFFFFF` | 7.75:1 | PASS (3:1) |
| 49 | Dark | Primary text cloud on bg | `#F5F7FA` | `#101521` | 17.00:1 | PASS (4.5:1) |
| 50 | Dark | Secondary text on bg | `#B8C2D3` | `#101521` | 10.16:1 | PASS (4.5:1) |
| 51 | Dark | Placeholder/helper (#8C9AB5) on bg | `#8C9AB5` | `#101521` | 6.43:1 | PASS (4.5:1) |
| 52 | Dark | Link text (#AFC0FF) on bg | `#AFC0FF` | `#101521` | 10.26:1 | PASS (4.5:1) |
| 53 | Dark | Focus ring (#AFC0FF) on bg | `#AFC0FF` | `#101521` | 10.26:1 | PASS (3:1) |
| 54 | Dark | Control boundary (#8C9AB5) on bg | `#8C9AB5` | `#101521` | 6.43:1 | PASS (3:1) |
| 55 | Dark | Input boundary (#8C9AB5) on bg | `#8C9AB5` | `#101521` | 6.43:1 | PASS (3:1) |
| 56 | Dark | Selected nav indicator cobalt, unringed, on bg | `#2447D8` | `#101521` | 2.58:1 | FAIL (3:1) | Fails: needs ring (control boundary) or indicator in #AFC0FF |
| 57 | Dark | Cobalt fill as edge, unringed, on bg | `#2447D8` | `#101521` | 2.58:1 | FAIL (3:1) | Fails: ring required |
| 58 | Dark | Amber text on bg | `#FFB86B` | `#101521` | 10.70:1 | PASS (4.5:1) |
| 59 | Dark | Jade text on bg | `#0F766E` | `#101521` | 3.33:1 | Fails: NOT PERMITTED for this use |
| 60 | Dark | Status success (#3FCFB4) text on bg | `#3FCFB4` | `#101521` | 9.38:1 | PASS (4.5:1) |
| 61 | Dark | Status info (#AFC0FF) text on bg | `#AFC0FF` | `#101521` | 10.26:1 | PASS (4.5:1) |
| 62 | Dark | Status warning (amber) text on bg | `#FFB86B` | `#101521` | 10.70:1 | PASS (4.5:1) |
| 63 | Dark | Status error (#FF8A80) text on bg | `#FF8A80` | `#101521` | 7.99:1 | PASS (4.5:1) |
| 64 | Dark | Primary text cloud on surface | `#F5F7FA` | `#1B2434` | 14.51:1 | PASS (4.5:1) |
| 65 | Dark | Secondary text on surface | `#B8C2D3` | `#1B2434` | 8.67:1 | PASS (4.5:1) |
| 66 | Dark | Placeholder/helper (#8C9AB5) on surface | `#8C9AB5` | `#1B2434` | 5.49:1 | PASS (4.5:1) |
| 67 | Dark | Link text (#AFC0FF) on surface | `#AFC0FF` | `#1B2434` | 8.76:1 | PASS (4.5:1) |
| 68 | Dark | Focus ring (#AFC0FF) on surface | `#AFC0FF` | `#1B2434` | 8.76:1 | PASS (3:1) |
| 69 | Dark | Control boundary (#8C9AB5) on surface | `#8C9AB5` | `#1B2434` | 5.49:1 | PASS (3:1) |
| 70 | Dark | Input boundary (#8C9AB5) on surface | `#8C9AB5` | `#1B2434` | 5.49:1 | PASS (3:1) |
| 71 | Dark | Selected nav indicator cobalt, unringed, on surface | `#2447D8` | `#1B2434` | 2.20:1 | FAIL (3:1) | Fails: needs ring (control boundary) or indicator in #AFC0FF |
| 72 | Dark | Cobalt fill as edge, unringed, on surface | `#2447D8` | `#1B2434` | 2.20:1 | FAIL (3:1) | Fails: ring required |
| 73 | Dark | Amber text on surface | `#FFB86B` | `#1B2434` | 9.14:1 | PASS (4.5:1) |
| 74 | Dark | Jade text on surface | `#0F766E` | `#1B2434` | 2.85:1 | Fails: NOT PERMITTED for this use |
| 75 | Dark | Status success (#3FCFB4) text on surface | `#3FCFB4` | `#1B2434` | 8.01:1 | PASS (4.5:1) |
| 76 | Dark | Status info (#AFC0FF) text on surface | `#AFC0FF` | `#1B2434` | 8.76:1 | PASS (4.5:1) |
| 77 | Dark | Status warning (amber) text on surface | `#FFB86B` | `#1B2434` | 9.14:1 | PASS (4.5:1) |
| 78 | Dark | Status error (#FF8A80) text on surface | `#FF8A80` | `#1B2434` | 6.82:1 | PASS (4.5:1) |
| 79 | Dark | Primary text cloud on raised | `#F5F7FA` | `#263247` | 12.01:1 | PASS (4.5:1) |
| 80 | Dark | Secondary text on raised | `#B8C2D3` | `#263247` | 7.18:1 | PASS (4.5:1) |
| 81 | Dark | Placeholder/helper (#8C9AB5) on raised | `#8C9AB5` | `#263247` | 4.54:1 | PASS (4.5:1) |
| 82 | Dark | Link text (#AFC0FF) on raised | `#AFC0FF` | `#263247` | 7.24:1 | PASS (4.5:1) |
| 83 | Dark | Focus ring (#AFC0FF) on raised | `#AFC0FF` | `#263247` | 7.24:1 | PASS (3:1) |
| 84 | Dark | Control boundary (#8C9AB5) on raised | `#8C9AB5` | `#263247` | 4.54:1 | PASS (3:1) |
| 85 | Dark | Input boundary (#8C9AB5) on raised | `#8C9AB5` | `#263247` | 4.54:1 | PASS (3:1) |
| 86 | Dark | Selected nav indicator cobalt, unringed, on raised | `#2447D8` | `#263247` | 1.82:1 | FAIL (3:1) | Fails: needs ring (control boundary) or indicator in #AFC0FF |
| 87 | Dark | Cobalt fill as edge, unringed, on raised | `#2447D8` | `#263247` | 1.82:1 | FAIL (3:1) | Fails: ring required |
| 88 | Dark | Amber text on raised | `#FFB86B` | `#263247` | 7.56:1 | PASS (4.5:1) |
| 89 | Dark | Jade text on raised | `#0F766E` | `#263247` | 2.35:1 | Fails: NOT PERMITTED for this use |
| 90 | Dark | Status success (#3FCFB4) text on raised | `#3FCFB4` | `#263247` | 6.62:1 | PASS (4.5:1) |
| 91 | Dark | Status info (#AFC0FF) text on raised | `#AFC0FF` | `#263247` | 7.24:1 | PASS (4.5:1) |
| 92 | Dark | Status warning (amber) text on raised | `#FFB86B` | `#263247` | 7.56:1 | PASS (4.5:1) |
| 93 | Dark | Status error (#FF8A80) text on raised | `#FF8A80` | `#263247` | 5.64:1 | PASS (4.5:1) |
| 94 | Dark | Divider #2B3A55 on bg | `#2B3A55` | `#101521` | 1.60:1 | Decorative (no requirement) |
| 95 | Dark | Surface step bg vs surface (decorative) | `#1B2434` | `#101521` | 1.17:1 | Decorative (no requirement) |
| 96 | Dark | Surface step surface vs raised (decorative) | `#263247` | `#1B2434` | 1.21:1 | Decorative (no requirement) |
| 97 | Dark | Primary button label white on cobalt | `#FFFFFF` | `#2447D8` | 7.08:1 | PASS (4.5:1) |
| 98 | Dark | Primary button hover label white on cobalt hover | `#FFFFFF` | `#1F3FCC` | 7.95:1 | PASS (4.5:1) |
| 99 | Dark | Primary button pressed label white on cobalt pressed | `#FFFFFF` | `#1A34B0` | 9.71:1 | PASS (4.5:1) |
| 100 | Dark | Primary button ring #8C9AB5 vs bg | `#8C9AB5` | `#101521` | 6.43:1 | PASS (3:1) |
| 101 | Dark | Primary button ring #8C9AB5 vs surface | `#8C9AB5` | `#1B2434` | 5.49:1 | PASS (3:1) |
| 102 | Dark | Primary button ring #8C9AB5 vs raised | `#8C9AB5` | `#263247` | 4.54:1 | PASS (3:1) |
| 103 | Dark | Secondary button label white on jade | `#FFFFFF` | `#0F766E` | 5.47:1 | PASS (4.5:1) |
| 104 | Dark | Secondary button hover label white on jade hover | `#FFFFFF` | `#0D6B63` | 6.36:1 | PASS (4.5:1) |
| 105 | Dark | Secondary button pressed label white on jade pressed | `#FFFFFF` | `#0A5550` | 8.65:1 | PASS (4.5:1) |
| 106 | Dark | Secondary button edge jade vs bg (ring recommended) | `#0F766E` | `#101521` | 3.33:1 | PASS (3:1) |
| 107 | Dark | Highlight label graphite on amber | `#171923` | `#FFB86B` | 10.27:1 | PASS (4.5:1) |
| 108 | Dark | Highlight hover label graphite | `#171923` | `#FFA94F` | 9.20:1 | PASS (4.5:1) |
| 109 | Dark | Highlight pressed label graphite | `#171923` | `#F59E45` | 8.22:1 | PASS (4.5:1) |
| 110 | Dark | Disabled label on disabled fill | `#AAB6CB` | `#2B3A55` | 5.58:1 | Exempt (reported) |
| 111 | Dark | Disabled label on surface | `#AAB6CB` | `#1B2434` | 7.61:1 | Exempt (reported) |
| 112 | Dark | Link vs body (colour-only distinction), dark | `#AFC0FF` | `#B8C2D3` | 1.01:1 | FAIL (3:1) | Colour-only cue fails; weight 600 + arrow used |
| 113 | Light | Link vs body (colour-only distinction), light | `#2447D8` | `#171923` | 2.47:1 | FAIL (3:1) | Colour-only cue fails; weight 600 + arrow used |
| 114 | Light | Link vs secondary body (colour-only distinction), light | `#2447D8` | `#475467` | 1.09:1 | FAIL (3:1) | Colour-only cue fails; weight 600 + arrow used |
| 115 | Photo | Cloud text over midnight scrim 0.70 on WHITE photo (composite #5D7082) | `#F5F7FA` | `#5D7082` | 4.77:1 | PASS (4.5:1) |
| 116 | Photo | White text over midnight scrim 0.70 on WHITE photo (composite #5D7082) | `#FFFFFF` | `#5D7082` | 5.12:1 | PASS (4.5:1) |
| 117 | Photo | Secondary #B8C2D3 text over midnight 0.70 on WHITE photo (composite #5D7082) | `#B8C2D3` | `#5D7082` | 2.85:1 | FAIL (4.5:1) | Not permitted over photos |
| 118 | Photo | Cloud text over dark-bg scrim 0.70 on WHITE photo (composite #585B64) | `#F5F7FA` | `#585B64` | 6.32:1 | PASS (4.5:1) |
| 119 | Photo | Cloud text over midnight scrim 0.85 on WHITE photo (composite #3A5168), recommended hero panel | `#F5F7FA` | `#3A5168` | 7.65:1 | PASS (4.5:1) |
| 120 | Photo | Secondary #B8C2D3 over midnight 0.85 on WHITE photo (composite #3A5168) | `#B8C2D3` | `#3A5168` | 4.57:1 | PASS (4.5:1) | Not permitted over photos |

---

## 3. Failures and required adjustments

| Pair | Ratio | Adjustment | Replacement and measured result |
|---|---|---|---|
| Amber text or edge on white (`#FFB86B`) | 1.70:1 | Not permitted. Amber is fill-only with a graphite label | Graphite `#171923` label on amber 10.27:1 |
| Jade text on any dark surface (`#0F766E`) | 3.33 / 2.85 / 2.35:1 | Not permitted. Jade is a fill with a white label | White on jade 5.47:1. For success text on dark, `#3FCFB4` |
| Cobalt as dark boundary, focus or indicator | 1.82 to 2.58:1 | 1px ring `#8C9AB5` on filled controls; indicator and focus in `#AFC0FF` | Ring 4.54 to 6.43:1; `#AFC0FF` 7.24 to 10.26:1 |
| Cobalt hover on dark (`#1F3FCC` vs background) | 2.29:1 | Same ring rule as above | Ring 6.43:1 on background |
| Secondary text over midnight scrim 0.70 on a photograph | 2.85:1 | Not permitted over photographs. Use cloud or white, or a 0.85 panel | Cloud 4.77:1 at 0.70; secondary 4.57:1 at 0.85 |
| Warning light `#7A4B00` colour-vision separation from error | ΔE 3.8 under deuteranopia | Replace warning with `#9A5B00` | ΔE 13.6 minimum across the light set; text 5.43:1 on white |
| Link colour alone vs body text | 1.01 to 2.47:1 | Inline links: weight 700 with permanent underline (approved exception, section 5); navigation: weight 600 | See section 5 |

---

## 4. Colour-vision simulation

Light set: success `#0F766E`, info `#2447D8`, warning `#9A5B00`, error `#A4161A`.
- Minimum ΔE across normal vision, protanopia, deuteranopia and tritanopia: 13.6 (deuteranopia, warning and error).
- Indicative pass against the threshold of 10. Human review still required.

Dark set: success `#3FCFB4`, info `#AFC0FF`, warning `#FFB86B`, error `#FF8A80`.
- Minimum ΔE: 16.3 (protanopia, success and error).
- Indicative pass.

Pairwise results for the original light warning (`#7A4B00`): ΔE 3.8 (deuteranopia) fails. The adjusted warning passes.

Limitations:
1. The simulation is an approximation. Individual vision varies, and no human observer was tested.
2. CIE76 ΔE is an older difference metric. A modern metric (CIEDE2000) may give different values.
3. The light set relies on lightness difference between warning and error, not hue alone. Icons and labels are mandatory.
4. Status colours are not shown against photography, where colour perception changes.

---

## 5. Link accessibility (final handover v5.2)

Approved treatment (exception to the no-underline rule):
- Inline links: weight 700, link colour, permanent underline 1px (hover 2px and stronger colour).
- Navigation links: weight 600, no permanent underline.
- Buttons: filled or outlined shapes, never underlined.
- Focus: 2px outline, 2px offset.

Measurement and what it establishes:
- Rendered in both themes (review renders not stored in the repository). Computed style checked: inline links `text-decoration-line: underline`, weight 700; navigation links `none`, weight 600.
- Colour-only contrast between inline links and body text still fails 3:1 (2.47:1 light; 1.66:1 dark against cloud; 1.01:1 dark against secondary text). The underline is therefore the required non-colour cue.
- WCAG 1.4.1 (Use of Color) is met for inline links by the permanent underline, which is a non-colour visual distinction. This conclusion rests on the underline being present and visible in the render; it is not a contrast-ratio result.
- Hover underline and hover colour: dark `#D2DCFF` on bg 13.40, surface 11.44, raised 9.46; light `#1F3FCC` on white 7.95.
- Focus outline: cobalt 7.08:1 on white; `#AFC0FF` 7.24 to 10.26:1 on dark surfaces.

Remaining limitations:
1. The underline exception is a deliberate deviation from the original brief. It must be accepted by the owner.
2. Visual distinctness of the underline on very bright or very dark displays is not measured on devices.
3. No screen-reader or keyboard testing has been performed (see `docs/36-platform-coverage.md`, section 6).

## 6. Photography and overlays (task 4)

Specification in `docs/34-design-system-specification.md` (Part A), section 8. Measured values:

| Case | Scrim | Text | Composite (white photo, worst case) | Ratio | Result |
|---|---|---|---|---|---|
| Light hero, standard | Midnight `#17324D` at 0.70 | Cloud `#F5F7FA` | `#5D7082` | 4.77:1 | PASS |
| Light hero, standard | Midnight at 0.70 | White `#FFFFFF` | `#5D7082` | 5.12:1 | PASS |
| Dark hero, standard | `#101521` at 0.70 | Cloud | `#585B64` | 6.32:1 | PASS |
| Panel for any text including secondary | Midnight at 0.85 | Secondary `#B8C2D3` | `#3A5168` | 4.57:1 | PASS |
| Panel for any text | Midnight at 0.85 | Cloud | `#3A5168` | 7.65:1 | PASS |
| Secondary text on standard scrim | Midnight at 0.70 | Secondary | `#5D7082` | 2.85:1 | FAIL, not permitted |

Worst case is pure white (`#FFFFFF`) behind the scrim. Real photographs are less bright, so the worst case is conservative. The rule is nevertheless measured on the photograph's brightest 10% of pixels under the text box, and the scrim alpha must be raised when that measurement exceeds the worst-case value the table supports.

Required rules:
1. Text on photographs uses cloud or white only. Secondary text uses a solid surface.
2. Card, banner and property text sits on a solid surface, not on the image. The image is shown above the text block.
3. Hero text uses a midnight scrim at 0.70, or a 0.85 panel where secondary text appears.
4. No gradient except the scrim. No text on images without a scrim.
5. Badges on images carry their own fill (amber with graphite label, 10.27:1; cobalt with white label, 7.08:1).
6. Buttons on images are solid fills, never ghost or outlined buttons.

---

## 7. Typography licence (task 5)

Evidence and status are in `docs/37-typography-licence.md`. Summary:
- Retrieved the official openfontlicense.org page. It identifies the text as "OFL version 1.1 (26 February 2007)". The fetch tool returned a summary, not the verbatim text, so verbatim verification is NOT COMPLETE.
- Retrieved the GitHub repository page for rsms/inter. It states that "Inter" is a Reserved Font Name by Rasmus Andersson, and that Inter is a trademark of Rasmus Andersson (DBA RSMS). The copyright line and the LICENSE.txt contents were not retrieved (the file is not on the allowlist).
- Result: licence identity confirmed through secondary and official summaries. Verbatim licence and copyright notice NOT VERIFIED. Bundling is blocked until the owner or a session with direct download access retrieves `OFL.txt` and Inter's `LICENSE.txt` and records their SHA-256.

---

## 8. Remaining limitations

1. Human colour-vision review is required before status colours are approved.
2. Inline link treatment is an owner decision (section 5).
3. Photograph rule uses a measured worst case; each hero image should still be spot-checked.
4. Focus ring width and offset were not measured for animation states.
5. Skeleton loading placeholders are decorative and exempt, but text on them must meet 4.5:1 once content loads.
6. Screen-reader and keyboard testing have not been performed in this specification.
