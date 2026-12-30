// Staging preview. This build is a demonstration of the GO website. It is produced only when GO_STAGING_PREVIEW is set
// (scripts/build-web.mjs). Every price and availability it shows is simulated, and nothing here can create a booking,
// hold inventory, take payment or issue a ticket. The preview contains no credentials.

import config from '../config.js';
import { el } from './dom.js';

export const PREVIEW_BANNER_TEXT =
  'Simulated inventory only. Nothing is booked, held, paid or ticketed. This is not the official GO booking website.';

export function previewOn() {
  return config.STAGING_PREVIEW === true;
}

// The booking control for a simulated quote. It is a real disabled button: it has no click handler, so it cannot
// submit a booking request or start payment. The label says why it is unavailable.
export function unavailableBookingControl() {
  const label = previewOn() ? 'Booking unavailable in preview' : 'Booking unavailable in this build';
  return el('div', { class: 'booking-unavailable' }, [
    el('button', { type: 'button', class: 'primary', disabled: true, text: label }),
    el('p', { class: 'help', text: 'Simulated prices are not held, so there is nothing to book.' }),
  ]);
}

// A persistent banner at the top of every page in a preview build. Built once, before the first render.
export function mountPreviewBanner() {
  if (!previewOn() || document.querySelector('.preview-banner')) return;
  document.body.prepend(
    el('div', { class: 'preview-banner', role: 'status' }, [
      el('strong', { text: 'STAGING PREVIEW' }),
      ' ',
      PREVIEW_BANNER_TEXT,
    ]),
  );
}
