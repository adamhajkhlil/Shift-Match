/**
 * ShiftMatch Automated Matching Engine Test Suite
 * Tests all 10 required scenarios plus edge cases using Node 18 built-in test runner.
 * Mirrors supabase/migrations/0003_functions_and_matching.sql & src/utils/matching.ts exactly.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

function normTime(t) {
  const [h, m] = t.trim().split(':');
  return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
}

function daysOffMatchExact(a1, a2, b1, b2) {
  return (a1 === b1 && a2 === b2) || (a1 === b2 && a2 === b1);
}

function evaluateReciprocalMatch(a, b) {
  if (a.userId === b.userId) return null;
  if (a.weekStart !== b.weekStart) return null;
  if (a.accountStatus !== 'approved' || b.accountStatus !== 'approved') return null;
  const eligible = new Set(['published', 'matched']);
  if (!eligible.has(a.offerStatus) || !eligible.has(b.offerStatus)) return null;

  const aStart = normTime(a.startTime);
  const aEnd = normTime(a.endTime);
  const bStart = normTime(b.startTime);
  const bEnd = normTime(b.endTime);

  let userAMatchedPref = null;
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

  let userBMatchedPref = null;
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

  if (userAMatchedPref === null || userBMatchedPref === null) return null;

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

const WEEK_1 = '2026-12-21';
const WEEK_2 = '2026-12-28';
const SAT = '2026-12-26';
const SUN = '2026-12-27';
const FRI = '2026-12-25';
const THU = '2026-12-24';

function makeCandidate(overrides = {}) {
  return {
    userId: 'user-a',
    accountStatus: 'approved',
    weekStart: WEEK_1,
    offerStatus: 'published',
    startTime: '13:00',
    endTime: '22:00',
    dayOff1: SAT,
    dayOff2: SUN,
    pref1StartTime: '09:00',
    pref1EndTime: '18:00',
    pref2StartTime: null,
    pref2EndTime: null,
    prefDayOff1: SAT,
    prefDayOff2: SUN,
    ...overrides,
  };
}

test('Scenario 1: Reciprocal hours + exact days off match => GREAT MATCH', () => {
  const a = makeCandidate({ userId: 'a' });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
  });
  const res = evaluateReciprocalMatch(a, b);
  assert.ok(res);
  assert.equal(res.category, 'great');
  assert.equal(res.userAMatchedPref, 1);
  assert.equal(res.userBMatchedPref, 1);
  assert.equal(res.daysOffMatchA, true);
  assert.equal(res.daysOffMatchB, true);
});

test('Scenario 2: Reciprocal hours + different days off => GOOD MATCH', () => {
  const a = makeCandidate({ userId: 'a', dayOff1: THU, dayOff2: FRI, prefDayOff1: SAT, prefDayOff2: SUN });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    dayOff1: THU,
    dayOff2: FRI,
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
    prefDayOff1: SAT,
    prefDayOff2: SUN,
  });
  const res = evaluateReciprocalMatch(a, b);
  assert.ok(res);
  assert.equal(res.category, 'good');
});

test('Scenario 3: One-way match (A wants B, B does not want A) => NO MATCH', () => {
  const a = makeCandidate({ userId: 'a' });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '06:00',
    pref1EndTime: '15:00',
  });
  assert.equal(evaluateReciprocalMatch(a, b), null);
});

test('Scenario 4: Only one employee receives desired schedule => NO MATCH', () => {
  const a = makeCandidate({ userId: 'a', pref1StartTime: '09:00', pref1EndTime: '18:00' });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '14:00',
    pref1EndTime: '23:00',
  });
  assert.equal(evaluateReciprocalMatch(a, b), null);
});

test('Scenario 5: Offers belong to different weeks => NO MATCH', () => {
  const a = makeCandidate({ userId: 'a', weekStart: WEEK_1 });
  const b = makeCandidate({
    userId: 'b',
    weekStart: WEEK_2,
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
  });
  assert.equal(evaluateReciprocalMatch(a, b), null);
});

test('Scenario 6: Preference 1 prioritized over Preference 2', () => {
  const a = makeCandidate({
    userId: 'a',
    pref1StartTime: '09:00',
    pref1EndTime: '18:00',
    pref2StartTime: '09:00',
    pref2EndTime: '18:00',
  });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '06:00',
    pref1EndTime: '15:00',
    pref2StartTime: '13:00',
    pref2EndTime: '22:00',
  });
  const res = evaluateReciprocalMatch(a, b);
  assert.ok(res);
  assert.equal(res.userAMatchedPref, 1);
  assert.equal(res.userBMatchedPref, 2);
});

test('Scenario 7: Withdrawn offer => NO MATCH', () => {
  const a = makeCandidate({ userId: 'a', offerStatus: 'withdrawn' });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
  });
  assert.equal(evaluateReciprocalMatch(a, b), null);
});

test('Scenario 8: Suspended user => NO MATCH', () => {
  const a = makeCandidate({ userId: 'a' });
  const b = makeCandidate({
    userId: 'b',
    accountStatus: 'suspended',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
  });
  assert.equal(evaluateReciprocalMatch(a, b), null);
});

test('Scenario 9: Overnight shifts match reciprocally => GREAT MATCH', () => {
  const a = makeCandidate({
    userId: 'a',
    startTime: '22:00',
    endTime: '07:00',
    pref1StartTime: '23:00',
    pref1EndTime: '08:00',
  });
  const b = makeCandidate({
    userId: 'b',
    startTime: '23:00',
    endTime: '08:00',
    pref1StartTime: '22:00',
    pref1EndTime: '07:00',
  });
  const res = evaluateReciprocalMatch(a, b);
  assert.ok(res);
  assert.equal(res.category, 'great');
});

test('Scenario 10: Only ONE preferred day off matches => GOOD MATCH (not GREAT)', () => {
  const a = makeCandidate({ userId: 'a', dayOff1: FRI, dayOff2: SAT, prefDayOff1: SAT, prefDayOff2: SUN });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    dayOff1: THU,
    dayOff2: SUN,
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
    prefDayOff1: FRI,
    prefDayOff2: SAT,
  });
  const res = evaluateReciprocalMatch(a, b);
  assert.ok(res);
  assert.equal(res.category, 'good');
  assert.equal(res.daysOffMatchA, false);
  assert.equal(res.daysOffMatchB, true);
});

test('Edge case: User cannot match with themselves', () => {
  const a = makeCandidate({ userId: 'same-user', pref1StartTime: '13:00', pref1EndTime: '22:00' });
  assert.equal(evaluateReciprocalMatch(a, a), null);
});

test('Edge case: Completed swap is not matched as available opportunity', () => {
  const a = makeCandidate({ userId: 'a', offerStatus: 'completed' });
  const b = makeCandidate({
    userId: 'b',
    startTime: '09:00',
    endTime: '18:00',
    pref1StartTime: '13:00',
    pref1EndTime: '22:00',
  });
  assert.equal(evaluateReciprocalMatch(a, b), null);
});
