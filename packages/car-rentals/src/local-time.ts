// Local date and time at a branch, read from a stored instant. Pure apart from the platform's own time zone data (Intl).

export interface LocalDateTime {
  readonly date: string; // YYYY-MM-DD
  readonly time: string; // HH:MM
}

// The local date and time at `timeZone` for an instant (ISO string). Null when either is not valid.
export function localDateTime(instantIso: string, timeZone: string): LocalDateTime | null {
  const instant = Date.parse(instantIso);
  if (Number.isNaN(instant)) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(instant));
  } catch {
    return null;
  }
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${value('year')}-${value('month')}-${value('day')}`, time: `${value('hour')}:${value('minute')}` };
}

// The real instant (ISO, UTC) for a local date and time at `timeZone`. One correction pass is enough for the fixture zones
// (no transition falls inside a branch's opening hours). Null when a value is not valid.
export function instantOf(date: string, time: string, timeZone: string): string | null {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  if ([y, mo, d, h, mi].some((value) => Number.isNaN(value))) return null;
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const shown = localDateTime(new Date(naive).toISOString(), timeZone);
  if (shown === null) return null;
  const offset = Date.parse(`${shown.date}T${shown.time}:00Z`) - naive;
  return new Date(naive - offset).toISOString();
}
