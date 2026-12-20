// The calendar date in Lagos, the home market. Dates are compared as YYYY-MM-DD strings. This module has no imports,
// so any view or data module can use it without creating an import cycle through the API client.
export function todayInLagos(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  const pick = (type) => parts.find((part) => part.type === type).value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}
