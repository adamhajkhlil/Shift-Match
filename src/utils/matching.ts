/**
 * TypeScript mirror of the contract-aware PostgreSQL matching engine.
 * PostgreSQL recompute_matches_for_week() remains authoritative in production.
 */
export interface MatchCandidate {
  userId: string;
  weeklyHours?: 28 | 40;
  accountStatus: 'pending' | 'approved' | 'rejected' | 'suspended';
  weekStart: string;
  offerStatus: 'draft' | 'published' | 'matched' | 'pending_swap' | 'completed' | 'withdrawn';
  startTime: string;
  endTime: string;
  dayOff1: string;
  dayOff2: string;
  dayOff3?: string | null;
  pref1StartTime: string;
  pref1EndTime: string;
  pref2StartTime?: string | null;
  pref2EndTime?: string | null;
  pref3StartTime?: string | null;
  pref3EndTime?: string | null;
  prefDayOff1: string;
  prefDayOff2: string;
  prefDayOff3?: string | null;
}

export interface MatchEvaluation {
  category: 'great' | 'good';
  userAMatchedPref: 1 | 2 | 3 | null;
  userBMatchedPref: 1 | 2 | 3 | null;
  daysOffMatchA: boolean;
  daysOffMatchB: boolean;
}

function normTime(t: string): string {
  const [h, m] = t.trim().split(':');
  return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
}

function days(values: Array<string | null | undefined>): string[] {
  return values.filter((value): value is string => Boolean(value));
}

export function daysOffMatchExact(
  a1: string, a2: string, b1: string, b2: string,
  a3?: string | null, b3?: string | null,
): boolean {
  const a = days([a1, a2, a3]).sort();
  const b = days([b1, b2, b3]).sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function daysOffOverlap(a: Array<string | null | undefined>, b: Array<string | null | undefined>): boolean {
  const offered = new Set(days(b));
  return days(a).some((value) => offered.has(value));
}

function matchedPreference(candidate: MatchCandidate, start: string, end: string): 1 | 2 | 3 | null {
  for (const [index, from, to] of [
    [1, candidate.pref1StartTime, candidate.pref1EndTime],
    [2, candidate.pref2StartTime, candidate.pref2EndTime],
    [3, candidate.pref3StartTime, candidate.pref3EndTime],
  ] as const) {
    if (from && to && normTime(from) === start) return index;
  }
  return null;
}

export function evaluateReciprocalMatch(a: MatchCandidate, b: MatchCandidate): MatchEvaluation | null {
  if (a.userId === b.userId || a.weekStart !== b.weekStart) return null;
  if (a.accountStatus !== 'approved' || b.accountStatus !== 'approved') return null;
  if ((a.weeklyHours ?? 40) !== (b.weeklyHours ?? 40)) return null;
  const eligible = new Set(['published', 'matched']);
  if (!eligible.has(a.offerStatus) || !eligible.has(b.offerStatus)) return null;

  const aStart = normTime(a.startTime);
  const aEnd = normTime(a.endTime);
  const bStart = normTime(b.startTime);
  const bEnd = normTime(b.endTime);
  const userAMatchedPref = matchedPreference(a, bStart, bEnd);
  const userBMatchedPref = matchedPreference(b, aStart, aEnd);

  const aOff = [a.prefDayOff1, a.prefDayOff2, a.prefDayOff3];
  const bOff = [b.prefDayOff1, b.prefDayOff2, b.prefDayOff3];
  const daysOffMatchA = daysOffOverlap(aOff, [b.dayOff1, b.dayOff2, b.dayOff3]);
  const daysOffMatchB = daysOffOverlap(bOff, [a.dayOff1, a.dayOff2, a.dayOff3]);
  if (userAMatchedPref === null || userBMatchedPref === null) return null;
  if (!daysOffMatchA && !daysOffMatchB) return null;

  const exactA = daysOffMatchExact(a.prefDayOff1, a.prefDayOff2, b.dayOff1, b.dayOff2, a.prefDayOff3, b.dayOff3);
  const exactB = daysOffMatchExact(b.prefDayOff1, b.prefDayOff2, a.dayOff1, a.dayOff2, b.prefDayOff3, a.dayOff3);
  const category = exactA && exactB && userAMatchedPref !== null && userBMatchedPref !== null ? 'great' : 'good';

  return { category, userAMatchedPref, userBMatchedPref, daysOffMatchA, daysOffMatchB };
}
