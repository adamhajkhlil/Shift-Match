/** CCMS parser tests with synthetic word boxes (no real employee data). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCcmsPhoto, mergeRows, isValidSchedule, scheduledMinutes, rowProblems, statusOf, readTimes, readDate } from '../../src/utils/ccmsParser.ts';

const W = 3000, H = 2250;
const blue = () => ({ left: 2680, right: 2880, hasText: true });
const box = (text, x, y, w = 56) => ({ text, left: x - w / 2, right: x + w / 2, top: y - 11, bottom: y + 11 });

/** days: [date, times | null, blueTotal, hoursShown]. slope tilts the rows like a hand-held photo. */
function photo(days, { slope = 0, shift = 0, zoom = 1, showZero = true } = {}) {
  const out = [];
  days.forEach(([date, times, total, hours], i) => {
    const y = 500 + i * 85;
    const put = (text, x, dy = 0, w) => out.push(box(text, (x + shift) * zoom, (y + slope * (x - 150) + dy) * zoom, w));
    put(date, 150, 0, 130);
    if (times) times.forEach((t, j) => put(t, 690 + (j % 2) * 62, j < 2 ? -15 : 15));
    else put('No Schedule', 720, 0, 110);
    put(hours ?? (times ? '08:00' : '00:00'), 990);
    put(total, 2560);
    if (total !== '00:00' || showZero) put(total, 2730);
  });
  return out;
}
const parse = (boxes, probe = blue) => parseCcmsPhoto(boxes, W, H, '2030-03-01', '2030-04-22', probe);
const S = ['09:00', '14:00', '15:00', '18:00'];
const days = Array.from({ length: 14 }, (_, i) => [`2030-03-${String(i + 1).padStart(2, '0')}`, S, `08:${String(i + 10)}`]);

test('two-line schedule is read line by line on tilted photos, without headings', () => {
  for (const slope of [-0.025, -0.01, 0, 0.012, 0.025]) {
    const rows = parse(photo(days, { slope }));
    assert.equal(rows.length, 14);
    rows.forEach((r, i) => { assert.deepEqual(r.times, [S[0], S[3]]); assert.equal(r.worked, days[i][2]); assert.deepEqual(r.issues, []); });
  }
});
test('columns do not depend on the framing of a first photo', () => {
  const [r] = parse(photo(days.slice(0, 6), { shift: 120, zoom: 0.93 }), () => ({ left: 2600, right: 2800, hasText: true }));
  assert.deepEqual(r.times, [S[0], S[3]]);
  assert.equal(r.worked, '08:10');
});
test('midnight values are kept as written and never re-ordered', () => {
  const rows = parse(photo([['2030-03-01', ['00:00', '05:00', '06:00', '09:00'], '08:00'], ['2030-03-02', ['15:00', '18:00', '19:00', '24:00'], '08:00']]));
  assert.deepEqual(rows[0].times, ['00:00', '09:00']);
  assert.deepEqual(rows[1].times, ['15:00', '24:00']);
});
test('impossible schedules are rejected', () => {
  assert.equal(isValidSchedule(['15:00', '09:00']), false);
  assert.equal(isValidSchedule(['20:00', '19:00']), false);
  assert.equal(isValidSchedule(['22:00', '07:00']), true);
  assert.equal(scheduledMinutes(['09:00', '18:00']), 480);
  assert.equal(scheduledMinutes(['09:00', '17:00']), 420, 'seven-hour contracts have no lunch deduction');
  assert.equal(scheduledMinutes(['00:00', '09:00']), 480);
  assert.equal(scheduledMinutes(['15:00', '24:00']), 480);
});
test('a misread digit is flagged by the Hours column', () => {
  const [r] = parse(photo([['2030-03-01', ['13:06', '17:00', '18:00', '22:00'], '08:09']]));
  assert.ok(r.issues.length);
});
test('No Schedule is explicit and automatically zero-hour; adjacent black Total is never substituted', () => {
  const rows = parse(photo([['2030-03-01', null, '00:00'], ['2030-03-02', S, '00:00']], { showZero: false }));
  assert.equal(rows[0].offDay, true);
  assert.equal(rows[0].worked, '00:00', 'a no-schedule row is a zero-hour rest day even when the blue cell is unread');
  assert.equal(statusOf({ ...rows[0], photo: 0 }), 'Repos');
  assert.deepEqual(rowProblems({ ...rows[0], photo: 0 }), []);
  assert.equal(statusOf({ ...rows[1], photo: 0 }), '', 'unread blue Total cannot be guessed as present or absent');
});
test('unread blue text stays empty, and the other Total is not substituted', () => {
  const boxes = photo([['2030-03-01', S, '08:30']]).filter(b => b.left < 2700);
  const [r] = parse(boxes, () => ({ left: 2680, right: 2880, hasText: true }));
  assert.equal(r.worked, null);
  assert.ok(rowProblems({ ...r, photo: 0 }).length);
});
test('overlapping photos give unique dates and disagreements are flagged', () => {
  const a = parse(photo(days.slice(0, 8))), b = parse(photo(days.slice(5, 14)));
  assert.equal(mergeRows(a, b).length, 14);
  const other = parse(photo([['2030-03-01', S, '07:00']]));
  assert.ok(mergeRows(a, other)[0].issues.includes('Two photos disagree'));
});
test('a gap filled by a second photo keeps that photo\'s warnings', () => {
  const clean = parse(photo([['2030-03-01', S, '08:00']]))[0];
  const noSchedule = { ...clean, times: [], issues: ['Schedule not read reliably'] };
  const doubtful = { ...clean, issues: ['Unusually long work period: please check'] };
  assert.deepEqual(mergeRows([noSchedule], [doubtful])[0].issues, doubtful.issues);
});
test('common OCR letter and punctuation confusions', () => {
  assert.deepEqual(readTimes('O9:OO 14.00'), ['09:00', '14:00']);
  assert.deepEqual(readTimes('24:30 99:00'), []);
});
test('attendance is inferred: positive worked time is present and zero is absent', () => {
  const row = { date: '2030-03-01', times: [S[0], S[3]], offDay: false, worked: '08:00', issues: [], y: 0, photo: 0 };
  assert.equal(statusOf(row), 'Présent');
  assert.equal(statusOf({ ...row, worked: '00:00' }), 'Absent');
  assert.equal(rowProblems(row).some(x => x.includes('status')), false);
});

test('a missing schedule is not automatically treated as an absence or a rest day', () => {
  const row = { date: '2030-03-02', times: [], offDay: false, worked: '00:00', issues: ['Schedule not read reliably'], y: 0, photo: 0 };
  assert.equal(statusOf(row), '');
  assert.ok(rowProblems(row).some(issue => issue.includes('schedule')));
  assert.equal(statusOf({ ...row, choice: 'Absent', times: [S[0], S[3]] }), 'Absent');
  assert.equal(statusOf({ ...row, choice: 'Repos' }), 'Repos');
});

test('French day-first and English month-first numeric dates are supported only with clear format evidence', () => {
  assert.equal(readDate('13/11/2026'), '2026-11-13');
  assert.equal(readDate('11/13/2026'), '2026-11-13');
  assert.equal(readDate('11/12/2026'), null, 'ambiguous dates are never guessed');
});


test('No Schedule is automatically a zero-hour rest day even when the blue Total is unread', () => {
  const [r] = parse(photo([['2030-03-01', null, '00:00']]), () => ({ left: 2680, right: 2880, hasText: false }));
  assert.equal(r.offDay, true);
  assert.equal(r.worked, '00:00');
  assert.deepEqual(rowProblems({ ...r, photo: 0 }), []);
  assert.equal(statusOf({ ...r, photo: 0 }), 'Repos');
});

test('the four schedule values use top-left and bottom-right, including midnight start', () => {
  const [r] = parse(photo([['2030-03-01', ['00:00', '03:00', '04:00', '09:00'], '08:00']]));
  assert.deepEqual(r.times, ['00:00', '09:00']);
  assert.equal(scheduledMinutes(r.times), 480);
  assert.deepEqual(r.issues, []);
});


test('two OCR line boxes preserve horizontal order for the 2×2 schedule', () => {
  const base = photo([['2030-03-01', S, '08:00']]);
  const withoutSchedule = base.filter(b => !(b.left > 600 && b.left < 900));
  const line = (text, y) => ({ text, left: 630, right: 810, top: y - 11, bottom: y + 11 });
  const [r] = parse([...withoutSchedule, line('00:00 03:00', 485), line('04:00 09:00', 515)]);
  assert.deepEqual(r.times, ['00:00', '09:00']);
  assert.equal(scheduledMinutes(r.times), 480);
});


test('a faded greyed-out blue Total is interpreted as 00:00 worked time', () => {
  const [r] = parse(photo([['2030-03-01', S, '00:00']]), () => ({ left: 2680, right: 2880, hasText: false }));
  assert.deepEqual(r.times, [S[0], S[3]]);
  assert.equal(r.worked, '00:00');
  assert.equal(statusOf({ ...r, photo: 0 }), 'Absent');
  assert.deepEqual(rowProblems({ ...r, photo: 0 }), []);
});
