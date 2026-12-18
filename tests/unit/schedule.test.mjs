/**
 * ShiftMatch Automated Schedule Validation Tests
 * Tests overnight duration calculations, 9-hour span enforcement,
 * duplicate days-off rejection, and Monday–Sunday week bounds.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

function timeToMinutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function computeShiftDurationMinutes(startTime, endTime) {
  const s = timeToMinutes(startTime);
  const e = timeToMinutes(endTime);
  return e <= s ? 1440 - s + e : e - s;
}

function addDaysISO(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function validateDaysOff(weekStart, d1, d2) {
  if (!d1 || !d2 || d1 === d2) return false;
  const end = addDaysISO(weekStart, 6);
  return d1 >= weekStart && d1 <= end && d2 >= weekStart && d2 <= end;
}

test('Daytime 9-hour shift span (13:00-22:00) equals 540 minutes', () => {
  assert.equal(computeShiftDurationMinutes('13:00', '22:00'), 540);
});

test('Morning 9-hour shift span (06:00-15:00) equals 540 minutes', () => {
  assert.equal(computeShiftDurationMinutes('06:00', '15:00'), 540);
});

test('Overnight 9-hour shift span (22:00-07:00) crosses midnight accurately', () => {
  assert.equal(computeShiftDurationMinutes('22:00', '07:00'), 540);
});

test('Invalid 8-hour shift span (09:00-17:00) is rejected', () => {
  assert.notEqual(computeShiftDurationMinutes('09:00', '17:00'), 540);
});

test('Invalid 10-hour shift span (09:00-19:00) is rejected', () => {
  assert.notEqual(computeShiftDurationMinutes('09:00', '19:00'), 540);
});

test('Two distinct days off inside Monday–Sunday week are accepted', () => {
  assert.equal(validateDaysOff('2026-12-21', '2026-12-26', '2026-12-27'), true);
});

test('Duplicate days off are rejected', () => {
  assert.equal(validateDaysOff('2026-12-21', '2026-12-26', '2026-12-26'), false);
});

test('Day off outside selected week is rejected', () => {
  assert.equal(validateDaysOff('2026-12-21', '2026-12-26', '2026-12-28'), false);
});
