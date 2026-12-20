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

const DAY_MS = 24 * 60 * 60 * 1000;

// The offset of `timeZone` from UTC at an instant, in milliseconds (local wall clock minus UTC). Null when a value is not valid.
function offsetMs(instantMs: number, timeZone: string): number | null {
  const local = localDateTime(new Date(instantMs).toISOString(), timeZone);
  if (local === null) return null;
  return Date.parse(`${local.date}T${local.time}:00Z`) - instantMs;
}

// The one real instant (ISO, UTC) at which the branch's clock shows `date` and `time`. Null when the time does not exist
// (a spring clock change skips it) or occurs twice (an autumn clock change repeats it), or when a value is not valid.
// This follows the same rule as car_local_instant in the database, so the API and the database never disagree.
export function instantOf(date: string, time: string, timeZone: string): string | null {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  if ([y, mo, d, h, mi].some((value) => Number.isNaN(value))) return null;
  // Date.UTC rolls an impossible date over (13 January is not a month), so the calendar fields are checked as written.
  if (mo < 1 || mo > 12 || h > 23 || mi > 59) return null;
  const wallMs = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(wallMs).getUTCDate() !== d) return null;
  // Only the offsets in force a day either side of the wall clock time can apply to it.
  const found = new Set<number>();
  for (const shift of [-DAY_MS, DAY_MS]) {
    const offset = offsetMs(wallMs + shift, timeZone);
    if (offset === null) return null;
    const candidate = wallMs - offset;
    const shown = localDateTime(new Date(candidate).toISOString(), timeZone);
    if (shown !== null && Date.parse(`${shown.date}T${shown.time}:00Z`) === wallMs) found.add(candidate);
  }
  if (found.size !== 1) return null;
  return new Date([...found][0]).toISOString();
}
