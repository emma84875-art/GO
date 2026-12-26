# GO platform coverage (v5.2)

Status: specification for the design system across the responsive website, Android and iOS. Nothing is implemented. Each product area keeps its own workflow; shared components carry the brand, product components carry the workflow.

Status: specification. Covers the design-system components, states and responsive rules needed for every GO product area on responsive web, Android and iOS. Nothing is implemented. Companion documents: `docs/34-design-system-specification.md` (Part A), `docs/35-accessibility-verification.md`, `docs/34-design-system-specification.md` (Part B), `docs/37-typography-licence.md`, the master GO blueprint (kept outside the repository; see the gaps list in docs/34, Part B).

Principle: shared components carry the visual language everywhere; product-specific components carry the workflow. Different products are NOT forced into one generic interface. A flight seat map, a cruise cabin picker and a car pickup-time selector are separate components built from shared tokens and shared primitives.

Platforms: W = responsive website (360 px minimum, 16 px side gutter); A = Android; I = iOS. Breakpoints and grid come from the approved token set (360, 768, 1024, 1280; 4, 8 and 12 columns; maximum content width 1200).

---

## 1. Shared design-system components (used by all product areas)

| Component | Purpose | States | W | A | I |
|---|---|---|---|---|---|
| Button, primary | Main conversion action | default, hover, pressed, focus, disabled, loading | cobalt, white label | cobalt, white label | cobalt, white label |
| Button, secondary | Secondary action | default, hover, pressed, focus, disabled, loading | jade, white label | jade, white label | jade, white label |
| Button, tertiary/ghost | Low-emphasis action on surfaces (not on photos) | default, hover, pressed, focus, disabled | cobalt label, no fill; ring on focus | same | same |
| Text link, inline | Links inside paragraphs | default, hover, focus, visited (not styled differently) | weight 700, underline | weight 700, underline | weight 700, underline |
| Link, navigation | Standalone navigation | default, hover, focus, selected | weight 600, no underline | weight 600, no underline | weight 600, no underline |
| Text input | Forms | default, focus, filled, error, disabled, read-only | `controlBorder` #667085 (light) / #8C9AB5 (dark) | same | same |
| Checkbox, radio, switch | Options | unchecked, checked, indeterminate, focus, disabled | ring boundaries | same | same |
| Select / date picker | Pick a value | closed, open, focus, error, disabled | ring boundaries | system picker where native | system picker where native |
| Card, surface | Result, booking and profile containers | default, hover (if clickable), focus, selected | solid surface | solid surface | solid surface |
| Badge / tag | Short labels | neutral, cobalt, jade, amber (one per region), status | amber with graphite label | same | same |
| Status message | Inline feedback | success, info, warning, error (icon and label always) | icon, label, colour | same | same |
| Toast / banner | Transient or page-level message | info, success, warning, error; dismissible | fixed bottom, 16 px gutter | snackbar | snackbar |
| Dialog / sheet | Modal confirm and detail | open, closing, focus trap | centred dialog ≥768 px; sheet below | bottom sheet | bottom sheet |
| Tabs / segmented control | Switch views | selected, hover, focus, disabled | underline-free: weight 600 plus surface change | same | same |
| Navigation bar | Primary navigation | active, hover, focus | horizontal ≥1024 px; collapsible below | bottom navigation | tab bar |
| Icon set | Meaning and status | 24 px, 20 px; decorative or labelled | labelled when meaningful | same | same |
| Skeleton / loader | Loading | loading, loaded, error | decorative plus text announcement | same | same |
| Empty state | No results | empty, error, offline | text plus illustration slot | same | same |
| Date and traveller stepper | Adults, children, rooms | min, max, disabled | +/- buttons ≥44 px | ≥48 dp | ≥44 pt |

Shared rules: minimum touch target 44 px (web and iOS) and 48 dp (Android). Focus ring on web and keyboard navigation: 2px cobalt or `#AFC0FF`, 2px offset. Reduce-motion respected on all platforms.

---

## 2. Product-specific components

Each area lists its own components. Shared primitives are reused; product workflows remain separate.

### 2.1 Flights
- Specific components: fare-family comparison table, itinerary segment card, layover indicator, baggage allowance row, seat map (W: grid; A/I: scrollable map with pinch zoom), fare-rule disclosure, airline logo slot.
- States: fare available, sold out, price changed, fare expired, segment cancelled.
- Responsive: W two-column results with filters at ≥1024 px; single column with filter sheet below. A/I single column with sticky price summary.
- Accessibility: seat availability uses text plus icon, never colour alone; seat map has a list alternative.

### 2.2 Hotels
- Specific components: room-type card, rate-plan row (refundable and non-refundable labels), property gallery (photo carousel with scrim rules), amenity list, map toggle, guest rating badge.
- States: room available, last rooms, sold out, price changed, rate restricted.
- Responsive: gallery in a 16:9 frame; card grid 3-up at ≥1280 px, 2-up at ≥768, single below. Map as a sheet on mobile.
- Photography: text on photographs uses the scrim rules; property text sits on solid surfaces.

### 2.3 Car rentals
- Specific components: pickup and drop-off location picker, pickup time selector, driver-age notice, vehicle class card, insurance option row, extras stepper.
- States: pickup closed, one-way fee applies, age restriction, vehicle unavailable.
- Responsive: map beside form on web; full-screen location search on mobile.

### 2.4 Holiday packages
- Specific components: package bundle summary (flight plus hotel plus transfer), component breakdown accordion, price-per-person selector, "included" list with jade markers.
- States: component changed, package incomplete, partial refund.
- Responsive: bundle summary becomes sticky on web; accordion on mobile.

### 2.5 Cruises
- Specific components: cabin category picker, deck plan viewer (zoom and pan; list alternative), itinerary port timeline, dining and shore-excursion add-ons, passenger documents section.
- States: cabin sold out, port change, document required.
- Responsive: deck plan full-width on web; list-first on mobile with a zoomable plan.

### 2.6 Activities and experiences
- Specific components: time-slot picker, participant type selector, meeting-point card, cancellation policy card, duration and language tags.
- States: slot sold out, minimum participants not met, weather-dependent notice.
- Responsive: slot picker as grid on web; horizontal scroll chips on mobile (with visible focus and 44 px targets).

### 2.7 Vacation rentals
- Specific components: house rules panel, host card, booking-length selector, cleaning-fee and deposit breakdown, guest-count limit.
- States: minimum stay not met, calendar unavailable, deposit required.
- Responsive: calendar side-by-side on web ≥1024 px; month-by-month on mobile.

### 2.8 Destination discovery
- Specific components: hero banner with photo scrim, destination tile grid, editorial collection row, search suggestion list, map explorer.
- States: loaded, no imagery (solid midnight fallback), offline.
- Responsive: hero 16:9 on web; 4:5 crop on mobile. Text on photographs only with scrim tokens.
- Photography: all hero rules from section 6 apply.

### 2.9 Itinerary management
- Specific components: itinerary timeline (day, time, item), add-to-calendar action, document attachment list, share-itinerary action, offline copy indicator.
- States: item changed, item cancelled, offline stale, shared.
- Responsive: timeline vertical everywhere; desktop adds side details.

### 2.10 Accounts and traveller profiles
- Specific components: traveller profile card, passport-field group (fields only; passport numbers are not stored in design examples), saved-traveller selector, preference toggles, sign-in options (password, passkey, social where offered), account security summary.
- States: profile incomplete, verification pending, expired document.
- Responsive: form in one column on mobile; two columns on web ≥768 px.
- Note: passport and identity fields are a later phase (owner decision carried over). Components are specified but not active.

### 2.11 Booking management
- Specific components: booking status chip (confirmed, pending, cancelled, changed, refund pending), booking detail summary, change-request form, cancellation summary, document download row.
- States: pending confirmation, changed, cancelled, refund pending, unavailable (supplier data missing).
- Responsive: list and detail split on web; list then detail on mobile.
- Status wording: must not imply confirmation before supplier confirmation (blueprint rule).

### 2.12 Checkout and payment states
- Specific components: order summary (sticky on web, collapsible on mobile), price breakdown, payment method selector (bank transfer, card where enabled), payment-state banner, 3-D Secure and redirect notice, order-total row.
- States: initiated, awaiting verification, verified, failed, expired, cancelled; price changed; session timeout.
- Responsive: single column on mobile with summary collapsed; two columns on web ≥1024 px.
- Rules: no payment success is shown from a browser redirect alone (blueprint rule). Payment states use icon plus label, never colour alone. Amber is never used on the price.
- Payment capture and supplier confirmation stay unavailable in this phase (blueprint restriction).

### 2.13 Customer support
- Specific components: help-article card, contact options list, case timeline, message composer, attachment chip, availability notice.
- States: case open, awaiting customer, resolved, closed; support offline.
- Responsive: two-pane on web; single-stream on mobile.

### 2.14 Notifications
- Specific components: notification list item (unread, read, action required), notification preferences, in-app banner, push-permission prompt (native only).
- States: unread, read, action required, dismissed, muted.
- Responsive: panel on web; full-screen list on mobile; system notifications on Android and iOS follow platform rules.

### 2.15 Deals, loyalty and promotions
- Specific components: promotion card (one amber tag maximum), loyalty tier badge, points balance, progress bar, promo-code field, terms disclosure.
- States: code valid, code invalid, code expired, tier unlocked, points pending.
- Responsive: carousel with arrows on web; swipe carousel on mobile with 44 px arrows.
- Amber budget applies: at most one amber element per card and per screen region.

---

## 3. Coverage matrix (summary)

| Area | Shared components used | Product-specific components | Key states | W | A | I |
|---|---|---|---|---|---|---|
| Flights | buttons, inputs, cards, tabs, dialogs, status | fare table, segment card, seat map | price changed, sold out | yes | yes | yes |
| Hotels | buttons, cards, gallery, badges, status | room card, rate row, gallery | last rooms, rate restricted | yes | yes | yes |
| Car rentals | inputs, pickers, cards, status | location picker, class card | pickup closed, age limit | yes | yes | yes |
| Holiday packages | cards, accordion, status | bundle summary, component breakdown | component changed | yes | yes | yes |
| Cruises | cards, tabs, dialogs, zoom viewer | cabin picker, deck plan, port timeline | cabin sold out, port change | yes | yes | yes |
| Activities | chips, slot grid, status | slot picker, meeting point | slot sold out, minimum not met | yes | yes | yes |
| Vacation rentals | calendar, inputs, status | house rules, deposit breakdown | minimum stay, deposit | yes | yes | yes |
| Destination discovery | hero, tiles, scrim, search | map explorer, collection row | no imagery, offline | yes | yes | yes |
| Itinerary | timeline, cards, sharing | itinerary timeline | item changed, stale | yes | yes | yes |
| Accounts | inputs, toggles, buttons | traveller card, security summary | verification pending | yes | yes | yes |
| Booking management | badges, cards, status, tables | booking detail, change form | pending, changed, refund pending | yes | yes | yes |
| Checkout and payment | buttons, status, summary | payment selector, payment-state banner | verifying, failed, expired | yes | yes | yes |
| Customer support | cards, composer, status | case timeline | awaiting customer | yes | yes | yes |
| Notifications | list items, banners | preferences, push prompt | unread, action required | yes | yes | yes |
| Deals and loyalty | cards, badges, progress | tier badge, points, code field | code invalid, tier unlocked | yes | yes | yes |

---

## 4. Responsive rules

- Breakpoints: 360 (minimum), 768, 1024, 1280. Grid: 4 columns (360), 8 (768), 12 (≥1024). Gutters 16, 24, 32. Maximum content width 1200.
- No horizontal page scroll at 360 px. Horizontally scrolling chip rows are the only permitted horizontal scroll and must expose a visible focus state and 44 px targets.
- Sticky summaries (checkout, booking detail): sticky on web at ≥1024 px; collapsible on mobile.
- Maps and deck plans: list-first on mobile; zoom and pan are supplemented by a list alternative.
- Destination photography: 16:9 on web hero; 4:5 on mobile. Scrim rules apply at every size.
- Android: Material-style window size classes mapped to the same breakpoints (compact, medium, expanded).
- iOS: Dynamic Type supported; layouts must not clip at the largest accessibility size.

## 5. Accessibility requirements (all platforms)

- Text contrast 4.5:1 normal, 3:1 large text and non-text, verified against `docs/35-accessibility-verification.md`.
- Status uses icon plus text label; colour alone never carries meaning.
- Inline links: weight 700, link colour, permanent underline (approved exception). Navigation links: weight 600, no underline. Buttons are filled or outlined and never underlined.
- Hover (web): stronger colour and visible underline (inline) or background tint (navigation). Keyboard focus: 2px outline, visible on every control.
- Touch targets: 44 px web and iOS, 48 dp Android.
- Screen readers: labels on every control; decorative imagery hidden from assistive technology; live regions for status changes (payment state, toast).
- Reduced motion, dark mode and text scaling respected.
- Keyboard: every workflow completable without a pointer on web. Focus order follows visual order.

## 6. Human validation still required

1. Colour-vision review of the status set.
2. Screen-reader testing on Android (TalkBack) and iOS (VoiceOver) for each product area.
3. Keyboard-only walkthrough of checkout and booking management.
4. Visual review of real licensed photography (hotels, destinations, property and promotional imagery).
5. Review of seat map, deck plan and map alternatives by users with low vision.
6. Review of inline-link exception with product and legal owners (accepted as a deliberate deviation).
7. Dark-mode review on physical Android and iOS devices (OLED black vs `#101521`).

## 7. External dependencies

1. Inter primary SIL OFL text and Inter copyright notice (bundling blocked).
2. Licensed photography for all product areas.
3. Supplier data for flights, hotels, car rentals, cruises and activities (affects booking-status content, not design tokens).
4. Native platform checks: TalkBack, VoiceOver, Dynamic Type and Android font scale.
