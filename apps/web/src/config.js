// Public configuration for the GO web app. Only the project URL and the PUBLISHABLE key belong here.
// Never put the service role key, a secret key or a database password in this file or in this app.
//
// Fill these in from the Supabase dashboard (Project Settings, API). Until then the app shows a notice
// and the sign-in and sign-up forms do nothing.
//
// FLIGHT_SEARCH_ENDPOINT: the absolute https address of the search service's search route, for example
// https://<search-service>.onrender.com/api/flights/search. The build adds only this origin to the
// Content-Security-Policy connect-src (scripts/build-web.mjs). Supplier keys (Duffel) live only on that
// server, never here. While this is null the app makes no flight request and shows a 'not connected'
// state. It never shows invented fares. Set it only after the search service is running and its origin
// is listed in that service's SEARCH_ALLOWED_ORIGINS.
// FLIGHT_SEARCH_MODE: the label the results carry, 'sandbox' or 'production' (the server confirms it).
// SUPPORT_EMAIL and SUPPORT_PHONE: published support details. Null until the owner supplies them.
// They are never invented; the page says the details are not yet published while they are null.
// API_BASE_URL: the absolute https address of the GO API (flight quotes, bookings, trips). The build adds only
// this origin to connect-src. While null, the fare selection is shown as not connected and nothing is sent.
// DEVELOPMENT_JOURNEY: must stay false here. Only a development build (GO_WEB_BUILD=development) turns it on,
// to offer the development sign-in. The production build refuses it.
export default {
  API_BASE_URL: null,
  DEVELOPMENT_JOURNEY: false,
  // Simulated inventory: false in source. A build turns it on only with GO_SAMPLE_INVENTORY=1 (labelled simulated data).
  SAMPLE_INVENTORY: false,
  // Staging preview: false in source. Set only by a GO_STAGING_PREVIEW build, which adds the banner and noindex.
  STAGING_PREVIEW: false,
  SUPABASE_URL: 'https://gghsvzighgqqamibjywu.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_n0jNAMww8t8H52CVVAHaGg_Bn0xMuCZ',
  FLIGHT_SEARCH_ENDPOINT: null,
  FLIGHT_SEARCH_MODE: 'sandbox',
  SUPPORT_EMAIL: null,
  SUPPORT_PHONE: null,
};
