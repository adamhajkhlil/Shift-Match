/**
 * Schedule math utilities (Africa/Tunis default, Monday–Sunday weeks,
 * overnight shift duration validation, with contract-specific 7h or 9h shift spans).
 */

export const DEFAULT_TIMEZONE = 'Africa/Tunis';

/** Parse HH:MM or HH:MM:SS to minutes since midnight */
export function timeToMinutes(time: string): number {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time.trim());
  if (!match) {
    throw new Error(`Invalid time format: "${time}". Expected HH:MM.`);
  }
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Time out of range: "${time}".`);
  }
  return h * 60 + m;
}

/** Normalize HH:MM:SS to HH:MM */
export function formatTimeHHMM(time: string): string {
  const parts = time.trim().split(':');
  return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`;
}

/** Format a one-hour lunch break as a start–end range, including midnight crossover. */
export function formatBreakWindow(breakStartTime: string | null | undefined): string | null {
  if (!breakStartTime) return null;
  const endMinutes = (timeToMinutes(breakStartTime) + 60) % 1440;
  const endTime = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
  return `${formatTimeHHMM(breakStartTime)}–${endTime}`;
}

/** Compute shift span in minutes, accurately crossing midnight for overnight shifts */
export function computeShiftDurationMinutes(startTime: string, endTime: string): number {
  const s = timeToMinutes(startTime);
  const e = timeToMinutes(endTime);
  if (e <= s) {
    return 1440 - s + e;
  }
  return e - s;
}

/** True if shift ends on the following calendar day (overnight) */
export function isOvernightShift(startTime: string, endTime: string): boolean {
  return timeToMinutes(endTime) <= timeToMinutes(startTime);
}

/** Validate a shift offer or preference against the selected contract's shift span and break. */
export function validateShiftSpan(
  startTime: string,
  endTime: string,
  expectedSpanMinutes = 540,
  breakMinutes = 60
): { valid: boolean; durationMinutes: number; paidMinutes: number; isOvernight: boolean; error?: string } {
  try {
    const durationMinutes = computeShiftDurationMinutes(startTime, endTime);
    const overnight = isOvernightShift(startTime, endTime);
    const paidMinutes = durationMinutes - breakMinutes;
    if (durationMinutes !== expectedSpanMinutes) {
      const expectedHrs = (expectedSpanMinutes / 60).toFixed(expectedSpanMinutes % 60 === 0 ? 0 : 1);
      const actualHrs = (durationMinutes / 60).toFixed(durationMinutes % 60 === 0 ? 0 : 1);
      return {
        valid: false,
        durationMinutes,
        paidMinutes,
        isOvernight: overnight,
        error: `Shift must be exactly ${expectedHrs} hours total (${breakMinutes ? `including ${breakMinutes} min break` : 'with no break'}). Selected shift is ${actualHrs} hours.`,
      };
    }
    return { valid: true, durationMinutes, paidMinutes, isOvernight: overnight };
  } catch (err) {
    return {
      valid: false,
      durationMinutes: 0,
      paidMinutes: 0,
      isOvernight: false,
      error: (err as Error).message,
    };
  }
}

/** Validate two distinct days off inside the selected Monday–Sunday week */
export function validateDaysOff(
  weekStart: string,
  dayOff1: string,
  dayOff2: string
): { valid: boolean; error?: string } {
  if (!dayOff1 || !dayOff2) {
    return { valid: false, error: 'Please select two days off.' };
  }
  if (dayOff1 === dayOff2) {
    return { valid: false, error: 'Days off must be two different days of the week.' };
  }
  const days = getWeekDays(weekStart).map((d) => d.iso);
  if (!days.includes(dayOff1) || !days.includes(dayOff2)) {
    return { valid: false, error: 'Selected days off must belong to the selected Monday–Sunday week.' };
  }
  return { valid: true };
}

/** Validate the contract-specific number of distinct days off in one Monday–Sunday week. */
export function validateSelectedDaysOff(
  weekStart: string,
  selectedDays: string[],
  requiredCount: number
): { valid: boolean; error?: string } {
  if (selectedDays.length !== requiredCount || selectedDays.some((day) => !day)) {
    return { valid: false, error: `Choose exactly ${requiredCount} days off.` };
  }
  if (new Set(selectedDays).size !== requiredCount) {
    return { valid: false, error: 'Days off must be different.' };
  }
  const weekDays = getWeekDays(weekStart).map((day) => day.iso);
  if (selectedDays.some((day) => !weekDays.includes(day))) {
    return { valid: false, error: 'All selected days off must belong to the selected week.' };
  }
  return { valid: true };
}

/** Return ISO date (YYYY-MM-DD) for Monday of the given date's week */
export function getMondayISO(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

/** Add days to an ISO YYYY-MM-DD date string safely in UTC */
export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Return all 7 days (Monday through Sunday) for a week_start ISO string */
export function getWeekDays(weekStartISO: string): Array<{ iso: string; shortLabel: string; dayName: string }> {
  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const shortNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return Array.from({ length: 7 }, (_, i) => {
    const iso = addDaysISO(weekStartISO, i);
    const [, m, d] = iso.split('-');
    return {
      iso,
      dayName: dayNames[i],
      shortLabel: `${shortNames[i]} ${d}/${m}`,
    };
  });
}

/** Format a week range nicely, e.g. "21–27 Dec 2026" */
export function formatWeekRange(weekStartISO: string): string {
  const endISO = addDaysISO(weekStartISO, 6);
  const s = new Date(`${weekStartISO}T00:00:00Z`);
  const e = new Date(`${endISO}T00:00:00Z`);
  const sMonth = s.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  const eMonth = e.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  const sDay = s.getUTCDate();
  const eDay = e.getUTCDate();
  const eYear = e.getUTCFullYear();
  if (sMonth === eMonth) {
    return `${sDay}–${eDay} ${eMonth} ${eYear}`;
  }
  return `${sDay} ${sMonth} – ${eDay} ${eMonth} ${eYear}`;
}

/** Format a single ISO date as "Sat, 26 Dec" */
export function formatShortDay(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** Format UTC timestamp in Africa/Tunis (or user configured timezone) */
export function formatTimestampLocal(utcIso: string, timezone = DEFAULT_TIMEZONE): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(utcIso));
  } catch {
    return utcIso.slice(0, 16).replace('T', ' ');
  }
}

/** Generate upcoming week options starting from offset (-2 = 2 weeks ago, up to +12 weeks ahead) */
export function getWeekOptions(pastWeeks = 2, futureWeeks = 10): Array<{ weekStart: string; weekEnd: string; label: string }> {
  const currentMonday = getMondayISO(new Date());
  const list: Array<{ weekStart: string; weekEnd: string; label: string }> = [];
  for (let i = -pastWeeks; i <= futureWeeks; i++) {
    const start = addDaysISO(currentMonday, i * 7);
    const end = addDaysISO(start, 6);
    const prefix = i === 0 ? 'This week: ' : i === 1 ? 'Next week: ' : '';
    list.push({ weekStart: start, weekEnd: end, label: `${prefix}${formatWeekRange(start)}` });
  }
  return list;
}
