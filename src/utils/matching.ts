/**
 * Reciprocal Schedule Matching Engine (TypeScript mirror of PostgreSQL SQL logic)
 * Used strictly for testing/display helpers; PostgreSQL recompute_matches_for_week()
 * is the authoritative source of truth in production.
 */

export interface MatchCandidate {
  userId: string;
  accountStatus: 'pending' | 'approved' | 'rejected' | 'suspended';
  weekStart: string;
  offerStatus: 'draft' | 'published' | 'matched' | 'pending_swap' | 'completed' | 'withdrawn';
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  dayOff1: string;   // YYYY-MM-DD
  dayOff2: string;   // YYYY-MM-DD
  pref1StartTime: string;
  pref1EndTime: string;
  pref2StartTime?: string | null;
  pref2EndTime?: string | null;
  prefDayOff1: string;
  prefDayOff2: string;
}

export interface MatchEvaluation {
  category: 'great' | 'good';
  userAMatchedPref: 1 | 2;
  userBMatchedPref: 1 | 2;
  daysOffMatchA: boolean;
  daysOffMatchB: boolean;
}

function normTime(t: string): string {
  const [h, m] = t.trim().split(':');
  return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
}

export function daysOffMatchExact(a1: string, a2: string, b1: string, b2: string): boolean {
  return (a1 === b1 && a2 === b2) || (a1 === b2 && a2 === b1);
}

/**
 * Evaluates whether two candidates form a valid reciprocal match.
 * Returns null if no valid reciprocal match exists.
 */
export function evaluateReciprocalMatch(a: MatchCandidate, b: MatchCandidate): MatchEvaluation | null {
  // Never match same user with themselves
  if (a.userId === b.userId) return null;
  // Never match different weeks
  if (a.weekStart !== b.weekStart) return null;
  // Never match unapproved or suspended accounts
  if (a.accountStatus !== 'approved' || b.accountStatus !== 'approved') return null;
  // Never match draft, withdrawn, pending_swap, or completed offers
  const eligible = new Set(['published', 'matched']);
  if (!eligible.has(a.offerStatus) || !eligible.has(b.offerStatus)) return null;

  const aStart = normTime(a.startTime);
  const aEnd = normTime(a.endTime);
  const bStart = normTime(b.startTime);
  const bEnd = normTime(b.endTime);

  // Check A's preference priority (Pref 1 > Pref 2) against B's offered working hours
  let userAMatchedPref: 1 | 2 | null = null;
  if (normTime(a.pref1StartTime) === bStart && normTime(a.pref1EndTime) === bEnd) {
    userAMatchedPref = 1;
  } else if (
    a.pref2StartTime &&
    a.pref2EndTime &&
    normTime(a.pref2StartTime) === bStart &&
    normTime(a.pref2EndTime) === bEnd
  ) {
    userAMatchedPref = 2;
  }

  // Check B's preference priority (Pref 1 > Pref 2) against A's offered working hours
  let userBMatchedPref: 1 | 2 | null = null;
  if (normTime(b.pref1StartTime) === aStart && normTime(b.pref1EndTime) === aEnd) {
    userBMatchedPref = 1;
  } else if (
    b.pref2StartTime &&
    b.pref2EndTime &&
    normTime(b.pref2StartTime) === aStart &&
    normTime(b.pref2EndTime) === aEnd
  ) {
    userBMatchedPref = 2;
  }

  // Reciprocal requirement: BOTH must match hours
  if (userAMatchedPref === null || userBMatchedPref === null) {
    return null;
  }

  // Both preferred days off must match the colleague's offered days off for GREAT MATCH
  const daysOffMatchA = daysOffMatchExact(a.prefDayOff1, a.prefDayOff2, b.dayOff1, b.dayOff2);
  const daysOffMatchB = daysOffMatchExact(b.prefDayOff1, b.prefDayOff2, a.dayOff1, a.dayOff2);

  return {
    category: daysOffMatchA && daysOffMatchB ? 'great' : 'good',
    userAMatchedPref,
    userBMatchedPref,
    daysOffMatchA,
    daysOffMatchB,
  };
}
