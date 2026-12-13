// Business dates. The search service and the web app both use the Lagos calendar date for "today" and for the age of a
// traveller on a departure date, so the API does too.

export function todayInLagos(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// The calendar date of an instant in the airport's own zone, so a traveller's age is read where they depart.
export function localDate(utc: string, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(utc));
}
