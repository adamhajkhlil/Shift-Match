/**
 * Coordinate-based parser for the CCMS time table.
 * Works on every photo independently: no headings and no stored x positions are needed.
 * Columns used: Date (row anchor), Schedule (first group after the date), blue far-right Total.
 */
export type OcrBox = { text: string; left: number; top: number; right: number; bottom: number };
export type Pixels = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };
export type BlueCell = { left: number; right: number; hasText: boolean };
export type BlueProbe = (x: number, y: number, h: number) => BlueCell | null;

export type CcmsRow = {
  date: string;
  times: string[];          // [] or exactly 2: first (top-left) and last (bottom-right) schedule times
  offDay: boolean;
  worked: string | null;    // blue far-right Total
  issues: string[];
  y: number;                // vertical position in the photo, 0..1
};

type Tok = OcrBox & { x: number; y: number; h: number };
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

export const toMinutes = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };

export function readTimes(text: string): string[] {
  const s = text.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  const out: string[] = [];
  for (const m of s.matchAll(/(?<!\d)(\d{1,2})\s?[:;.]\s?([0-5]\d)(?!\d)/g)) {
    const h = Number(m[1]);
    if (h < 24 || (h === 24 && m[2] === '00')) out.push(String(h).padStart(2, '0') + ':' + m[2]);
  }
  return out;
}

const validIsoDate = (year: number, month: number, day: number): string | null => {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
    ? year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0') : null;
};

type DateParts = { iso?: string; dmy?: string; mdy?: string };
const dateParts = (text: string): DateParts => {
  const s = text.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  const iso = s.match(/(20\d\d)\s?[-–—./]\s?(\d{1,2})\s?[-–—./]\s?(\d{1,2})/);
  if (iso) return { iso: validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3])) ?? undefined };
  const local = s.match(/(?<!\d)(\d{1,2})\s?[-–—./]\s?(\d{1,2})\s?[-–—./]\s?(20\d\d)(?!\d)/);
  if (!local) return {};
  const a = Number(local[1]), b = Number(local[2]), year = Number(local[3]);
  return { dmy: validIsoDate(year, b, a) ?? undefined, mdy: validIsoDate(year, a, b) ?? undefined };
};

/** Read unambiguous ISO, day-first or month-first dates. Ambiguous local dates need photo-level format evidence. */
export function readDate(text: string): string | null {
  const p = dateParts(text);
  if (p.iso) return p.iso;
  if (p.dmy && !p.mdy) return p.dmy;
  if (p.mdy && !p.dmy) return p.mdy;
  return null;
}

/** The visible schedule is represented only by its top-left start and bottom-right end. */
export function isValidSchedule(times: string[]): boolean {
  if (times.length !== 2) return false;
  const start = toMinutes(times[0]);
  let end = toMinutes(times[1]);
  if (times[1] === '24:00') end = 1440;
  if (end <= start) end += 1440;
  const span = end - start;
  return span > 60 && span <= 16 * 60;
}

/** CCMS schedule span includes the one-hour unpaid break (e.g. 09:00–18:00 = 8h). */
export function scheduledMinutes(times: string[]): number {
  if (!isValidSchedule(times)) return 0;
  let end = times[1] === '24:00' ? 1440 : toMinutes(times[1]);
  const start = toMinutes(times[0]);
  if (end <= start) end += 1440;
  const span = end - start;
  return Math.max(0, span - (span > 7 * 60 ? 60 : 0));
}

/** Photos are never perfectly straight: find how much the rows slope, at the top and at the bottom. */
function findSlope(anchors: Tok[], cells: Tok[], h: number, width: number, height: number) {
  const x0 = median(anchors.map(a => a.x));
  const yc = median(anchors.map(a => a.y));
  const far = cells.filter(c => c.x > x0 + width * 0.27);
  let best = { a: 0, b: 0, score: -Infinity };
  for (let a = -0.08; a <= 0.0801; a += 0.001) {
    for (let b = -0.08; b <= 0.0801; b += 0.004) {
      let score = -(Math.abs(a) + Math.abs(b)) * 20;
      for (const c of far) {
        const y = c.y - (a + b * (c.y - yc) / height) * (c.x - x0);
        let d = Infinity;
        for (const n of anchors) d = Math.min(d, Math.abs(n.y - y));
        score += Math.exp(-((d / (0.45 * h)) ** 2));
      }
      if (score > best.score) best = { a, b, score };
    }
  }
  const at = (y: number) => best.a + best.b * (y - yc) / height;
  return {
    straighten: (x: number, y: number) => y - at(y) * (x - x0),
    bend: (x: number, y: number) => y + at(y) * (x - x0),
  };
}

export function parseCcmsPhoto(
  boxes: OcrBox[], width: number, height: number, start: string, end: string, blueAt: BlueProbe,
): CcmsRow[] {
  const toks: Tok[] = boxes.map(b => ({ ...b, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, h: Math.max(1, b.bottom - b.top) }));

  const datePartsByToken = toks.map(t => ({ t, parts: dateParts(t.text) }))
    .filter(x => x.t.x < width * 0.4 && (x.parts.iso || x.parts.dmy || x.parts.mdy));
  const dmyEvidence = datePartsByToken.filter(x => !x.parts.iso && !!x.parts.dmy && !x.parts.mdy).length;
  const mdyEvidence = datePartsByToken.filter(x => !x.parts.iso && !!x.parts.mdy && !x.parts.dmy).length;
  // A local numeric date is resolved only when this photo contains unambiguous evidence of its format.
  const localFormat: 'dmy' | 'mdy' | null = dmyEvidence > 0 && mdyEvidence === 0 ? 'dmy'
    : mdyEvidence > 0 && dmyEvidence === 0 ? 'mdy' : null;
  const byDate = new Map<string, Tok>();
  for (const { t, parts } of datePartsByToken) {
    const dmyInRange = !!parts.dmy && parts.dmy >= start && parts.dmy <= end;
    const mdyInRange = !!parts.mdy && parts.mdy >= start && parts.mdy <= end;
    const date = parts.iso || (dmyInRange && !mdyInRange ? parts.dmy
      : mdyInRange && !dmyInRange ? parts.mdy
      : localFormat ? parts[localFormat] : null);
    if (date && date >= start && date <= end) byDate.set(date, t);
  }
  const anchors = [...byDate.entries()].map(([date, t]) => ({ ...t, date })).sort((p, q) => p.y - q.y);
  if (!anchors.length) return [];

  const cells = toks.filter(t => !readDate(t.text) && readTimes(t.text).length);
  const h = median((cells.length ? cells : anchors).map(t => t.h));
  const slope = findSlope(anchors, cells, h, width, height);
  const pitch = median(anchors.slice(1).map((a, i) => a.y - anchors[i].y)) || h * 3;

  return anchors.map((a, i) => {
    const prev = anchors[i - 1], next = anchors[i + 1];
    const top = prev && a.y - prev.y < pitch * 1.6 ? (prev.y + a.y) / 2 : a.y - pitch / 2;
    const bottom = next && next.y - a.y < pitch * 1.6 ? (a.y + next.y) / 2 : a.y + pitch / 2;
    const row = toks
      .map(t => ({ ...t, sy: slope.straighten(t.x, t.y) }))
      .filter(t => t.x > a.right && t.sy >= top && t.sy < bottom)
      .sort((p, q) => p.left - q.left);

    // Blue cell for this row, located by colour.
    const probeX = width * 0.9;
    let blue = blueAt(probeX, slope.bend(probeX, a.y), h);
    if (blue) { const cx = (blue.left + blue.right) / 2; blue = blueAt(cx, slope.bend(cx, a.y), h) ?? blue; }

    const timed = row.filter(t => readTimes(t.text).length);
    const inBlue = (t: Tok) => !!blue && t.x > blue.left - h * 0.3 && t.x < blue.right + h * 0.3;
    const left = timed.filter(t => !inBlue(t) && (!blue || t.x < blue.left));

    // Schedule = first cluster of times after the date (a wide gap separates it from "Hours").
    const group: typeof left = [];
    let edge = -Infinity;
    for (const t of left) {
      if (group.length && t.left - edge > h * 2.8) break;
      group.push(t); edge = Math.max(edge, t.right);
    }
    const count = group.reduce((n, t) => n + readTimes(t.text).length, 0);
    const issues: string[] = [];
    let times: string[] = [];
    if (count === 4) {
      // The cell has TWO lines. Separate the lines first, then read each left to right.
      const items = group.flatMap(t => {
        const normalized = t.text.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
        const matches = [...normalized.matchAll(/(?<!\d)(\d{1,2})\s?[:;.]\s?([0-5]\d)(?!\d)/g)];
        return matches.flatMap(m => {
          const hour = Number(m[1]);
          if (!(hour < 24 || (hour === 24 && m[2] === '00'))) return [];
          const offset = (m.index! + m[0].length / 2) / Math.max(1, normalized.length);
          return [{ time: String(hour).padStart(2, '0') + ':' + m[2], x: t.left + offset * (t.right - t.left), y: t.sy }];
        });
      });
      items.sort((p, q) => p.y - q.y);
      const lines = [items.slice(0, 2), items.slice(2)];
      if (lines[1][0].y - lines[0][1].y > h * 0.45) {
        const visualOrder = lines.flatMap(l => l.sort((p, q) => p.x - q.x).map(v => v.time));
        // The schedule is a 2×2 display: use top-left and bottom-right only.
        times = [visualOrder[0], visualOrder[3]];
      }
    }

    const noScheduleText = /no\s*sch|sans\s*horaire|aucun|repos/i.test(row.map(t => t.text).join(' '));
    const allZero = timed.length >= 3 && timed.every(t => readTimes(t.text).every(v => v === '00:00'));
    const offDay = count < 2 && (noScheduleText || allZero);
    if (!offDay && !isValidSchedule(times)) { issues.push('Schedule not read reliably'); times = []; }

    // The Hours column is never imported; it only catches a misread digit in the schedule.
    const hours = left.find(t => !group.includes(t) && t.left - edge < width * 0.09);
    const hoursValue = hours ? readTimes(hours.text)[0] : undefined;
    if (times.length === 2 && isValidSchedule(times) && hoursValue && hoursValue !== '00:00') {
      if (scheduledMinutes(times) !== toMinutes(hoursValue)) issues.push(`Schedule duration does not match the ${hoursValue} Hours check`);
    } else if (times.length === 2 && ![420, 480].includes(scheduledMinutes(times))) {
      issues.push('Schedule is not a standard 7h or 8h net shift: please check');
    }

    const blueValues = timed.filter(inBlue).flatMap(t => readTimes(t.text));
    let worked: string | null = blueValues.length === 1 ? blueValues[0] : null;
    // CCMS greys out the blue Total when the daily worked value is 00:00.
    // A blue cell with no visible (including faint grey) digits is therefore an explicit zero,
    // not an unread value that should be sent back for manual entry.
    if (blue && !blue.hasText) worked = '00:00';
    // The black Total just left of the blue column, used only as a cross-check.
    const adj = blue ? [...left].reverse().find(t => t.x > blue!.left - width * 0.12) : undefined;
    const adjValue = adj ? readTimes(adj.text).slice(-1)[0] : undefined;
    // The adjacent black Total is a cross-check only; never substitute it for the blue value.
    if (offDay) {
      if (worked && worked !== '00:00') issues.push('Worked time on a day with no schedule');
      // A row with no schedule is a rest day: it contributes zero hours even when
      // the blue cell is blank or OCR cannot read it.
      worked = '00:00';
    } else if (!worked) issues.push('Blue Total not read');
    else if (adjValue && adjValue !== worked) issues.push(`Blue Total ${worked} differs from the Total beside it (${adjValue})`);

    return { date: a.date, times, offDay, worked, issues, y: a.y / height };
  });
}

/** Combine overlapping photos. Two different readings of one date are flagged, never silently chosen. */
export function mergeRows<T extends CcmsRow>(current: T[], incoming: T[]): T[] {
  const map = new Map(current.map(r => [r.date, r]));
  for (const r of incoming) {
    const old = map.get(r.date);
    if (!old) { map.set(r.date, r); continue; }
    const clash = (old.worked && r.worked && old.worked !== r.worked)
      || (old.times.length && r.times.length && old.times.join() !== r.times.join());
    const aboutTotal = (x: string) => /Blue Total|Worked time/.test(x);
    // Each value keeps the warnings of the reading it came from, so filling a gap never hides a doubt.
    const pick = (has: (x: T) => boolean, warnings: (x: T) => number) =>
      has(old) && has(r) ? (warnings(r) < warnings(old) ? r : old) : has(r) ? r : old;
    const count = (total: boolean) => (x: T) => x.issues.filter(i => aboutTotal(i) === total).length;
    const sched = pick(x => x.times.length === 2 || x.offDay, count(false));
    const total = pick(x => x.worked !== null, count(true));
    const merged = {
      ...sched, worked: total.worked,
      issues: [...sched.issues.filter(i => !aboutTotal(i)), ...total.issues.filter(aboutTotal)],
    };
    if (clash) merged.issues = [...new Set([...merged.issues, 'Two photos disagree'])];
    map.set(r.date, merged);
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Finds the blue column from the pixels, at any height in the photo. */
export function makeBlueProbe(img: Pixels): BlueProbe {
  const { width, height, data } = img;
  const isBlue = (x: number, y: number) => {
    const i = (y * width + x) * 4, r = data[i], b = data[i + 2];
    return r < 80 && b - r > 20 && b > 30;
  };
  return (_x, y, h) => {
    const lefts: number[] = [], rights: number[] = [];
    let bright = 0, total = 0;
    for (let yy = Math.round(y - h * 0.6); yy <= Math.round(y + h * 0.6); yy++) {
      if (yy < 0 || yy >= height) continue;
      let best: [number, number] = [0, 0], from = -1, last = -1;
      for (let x = Math.floor(width * 0.6); x <= width; x++) {
        const blue = x < width && isBlue(x, yy);
        if (blue) { if (from < 0 || x - last > h * 1.2) from = x; last = x; if (last - from > best[1] - best[0]) best = [from, last]; }
      }
      const [l, r] = best;
      if (r - l < width * 0.03) continue;
      lefts.push(l); rights.push(r);
      for (let x = l + 6; x < r - 6; x++) {
        const i = (yy * width + x) * 4;
        total++;
        const red = data[i], green = data[i + 1], blueChannel = data[i + 2];
        const luminance = red * 0.3 + green * 0.6 + blueChannel * 0.1;
        const chroma = Math.max(red, green, blueChannel) - Math.min(red, green, blueChannel);
        // Neutral grey/white glyphs remain detectable even when CCMS fades 00:00 text.
        if (luminance > 145 && chroma < 65) bright++;
      }
    }
    if (!lefts.length) return null;
    return { left: median(lefts), right: median(rights), hasText: bright > total * 0.006 };
  };
}

/** Area of the photo to zoom into and read again when a row was not read cleanly. */
export function rowStrip(row: CcmsRow, width: number, height: number) {
  const centre = row.y * height, half = height * 0.028;
  const top = Math.max(0, Math.round(centre - half));
  return { left: 0, top, width, height: Math.min(height - top, Math.round(half * 2)) };
}

/** Accept the zoomed reading only for rows that needed it; a clean zoomed row replaces the doubtful one. */
export function applyReread<T extends CcmsRow>(rows: T[], again: T | undefined): T[] {
  if (!again) return rows;
  return rows.map(r => {
    if (r.date !== again.date || !r.issues.length) return r;
    if (!again.issues.length) return again;
    const merged = mergeRows([r], [again])[0];
    return { ...merged, issues: merged.issues.filter(x => x !== 'Two photos disagree') };
  });
}

export type DayStatus = 'Présent' | 'Absent' | 'Congé payé' | 'Congé maladie' | 'Repos';
export type ReviewRow = CcmsRow & { photo: number; scheduleText?: string; choice?: DayStatus | ''; manual?: boolean };

export const isDuration = (v: string | null) => !!v && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v);

/** Attendance is inferred from the blue daily total. Leave is applied separately by the employee. */
export const statusOf = (r: ReviewRow): DayStatus | '' =>
  r.choice || (r.offDay ? 'Repos' : !isValidSchedule(r.times) || !isDuration(r.worked) ? '' : toMinutes(r.worked!) === 0 ? 'Absent' : 'Présent');

export function rowProblems(r: ReviewRow): string[] {
  const out = [...r.issues];
  const status = statusOf(r);
  if (status !== 'Repos' && !isDuration(r.worked)) out.push('Enter the blue Total (HH:MM)');
  if (status !== 'Repos' && !isValidSchedule(r.times)) out.push('Enter the schedule start and end times');
  return out;
}