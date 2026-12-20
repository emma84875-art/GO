// Branch-local time text for car rental pages. Pure: no DOM and no browser time zone. The API sends each time already in the
// branch's own zone (pickupLocal, returnLocal, holdEndsLocal as { date, time, timeZone }), so this only formats it.

// A calendar date such as "Fri 15 Jan 2027". The date is formatted in UTC so that no viewer's zone can move it.
export function calendarDate(isoDate) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(new Date(`${isoDate}T00:00:00Z`));
  const value = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('weekday')} ${value('day')} ${value('month')} ${value('year')}`;
}

// "Fri 15 Jan 2027, 10:00 local branch time". Null when the API sent no local time.
export function branchTimeText(local) {
  if (!local) return '';
  return `${calendarDate(local.date)}, ${local.time} local branch time`;
}

// "10:15 local branch time at the pickup branch", the time a hold ends.
export function holdEndsText(local) {
  if (!local) return '';
  return `${local.time} local branch time at the pickup branch`;
}
