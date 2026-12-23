import { Capacitor, registerPlugin } from '@capacitor/core';

export type CcmsTable = { headers: string[]; rows: string[][] };
export type CcmsSnapshot = {
  url: string;
  title: string;
  capturedAt: string;
  tables: CcmsTable[];
  text: string;
};
export type CcmsImportRow = {
  date: string;
  shiftStart?: string;
  shiftEnd?: string;
  worked?: string;
  delay?: string;
  status?: 'Présent' | 'Absent' | 'Congé payé' | 'Congé maladie' | 'Repos';
  source: string;
};
type CcmsNativePlugin = {
  openCcms(): Promise<void>;
  closeCcms(): Promise<void>;
  addListener(eventName: 'ccmsSnapshot', listener: (event: { snapshot: string }) => void): Promise<{ remove: () => Promise<void> }>;
};
export const CcmsBrowser = registerPlugin<CcmsNativePlugin>('CcmsBrowser');

export async function openCcmsLogin() {
  if (Capacitor.isNativePlatform()) return CcmsBrowser.openCcms();
  throw new Error('The authenticated CCMS scraper is available in the installed Android app, not the browser version.');
}

const normalize = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function dateValue(value: string): string | null {
  const s = value.trim();
  let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return null;
}
function timeValue(value: string): string | undefined {
  const m = value.match(/(?:^|\D)(\d{1,2})[:hH](\d{2})(?:\D|$)/);
  if (!m) return undefined;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}
function durationValue(value: string): string | undefined {
  const v = value.trim();
  let m = v.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m) return String(Number(m[1])).padStart(2, '0') + ':' + m[2];
  m = v.match(/^(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hours?)$/i);
  if (m) { const mins = Math.round(Number(m[1].replace(',', '.')) * 60); return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0'); }
  return undefined;
}
export function parseCcmsSnapshot(snapshot: CcmsSnapshot): { rows: CcmsImportRow[]; tableCount: number; ignoredRows: number } {
  const output = new Map<string, CcmsImportRow>();
  let ignoredRows = 0;
  for (const table of snapshot.tables || []) {
    const headers = table.headers.map(normalize);
    const find = (patterns: RegExp[]) => headers.findIndex(h => patterns.some(p => p.test(h)));
    const dateCol = find([/^date$/, /work date/, /shift date/, /jour/]);
    if (dateCol < 0) continue;
    const startCol = find([/scheduled.*start/, /planned.*start/, /start time/, /heure.*debut/, /debut.*prevu/, /^start$/, /arrivee/]);
    const endCol = find([/scheduled.*end/, /planned.*end/, /end time/, /heure.*fin/, /fin.*prevu/, /^end$/, /depart/]);
    const workedCol = find([/worked.*(hours|time)/, /(hours|time).*worked/, /actual.*duration/, /duree.*travail/, /heures.*travaille/, /^worked$/, /^duration$/]);
    const actualInCol = find([/actual.*in/, /clock.*in/, /punch.*in/, /check.*in/, /^in punch$/]);
    const actualOutCol = find([/actual.*out/, /clock.*out/, /punch.*out/, /check.*out/, /^out punch$/]);
    const lateCol = find([/late/, /retard/]);
    const statusCol = find([/status/, /statut/, /absence/]);
    for (const cells of table.rows) {
      const date = dateValue(cells[dateCol] || '');
      if (!date) { ignoredRows++; continue; }
      const start = startCol >= 0 ? timeValue(cells[startCol] || '') : undefined;
      const end = endCol >= 0 ? timeValue(cells[endCol] || '') : undefined;
      let worked = workedCol >= 0 ? durationValue(cells[workedCol] || '') : undefined;
      if (!worked && actualInCol >= 0 && actualOutCol >= 0) {
        const actualIn = timeValue(cells[actualInCol] || '');
        const actualOut = timeValue(cells[actualOutCol] || '');
        if (actualIn && actualOut) {
          const toMinutes = (t: string) => Number(t.slice(0,2))*60 + Number(t.slice(3,5));
          const span = (toMinutes(actualOut) - toMinutes(actualIn) + 1440) % 1440;
          const net = Math.max(0, span - 60);
          worked = String(Math.floor(net / 60)).padStart(2, '0') + ':' + String(net % 60).padStart(2, '0');
        }
      }
      const delay = lateCol >= 0 ? durationValue(cells[lateCol] || '') : undefined;
      const rawStatus = statusCol >= 0 ? normalize(cells[statusCol] || '') : '';
      let status: CcmsImportRow['status'];
      if (/absent|absence/.test(rawStatus)) status = 'Absent';
      else if (/leave|vacation|conge paye/.test(rawStatus)) status = 'Congé payé';
      else if (/sick|maladie/.test(rawStatus)) status = 'Congé maladie';
      else if (/rest|off|repos/.test(rawStatus)) status = 'Repos';
      else if (rawStatus || start || end || worked) status = 'Présent';
      const row: CcmsImportRow = { date, ...(start ? { shiftStart: start } : {}), ...(end ? { shiftEnd: end } : {}), ...(worked ? { worked } : {}), ...(delay ? { delay } : {}), ...(status ? { status } : {}), source: cells.join(' | ') };
      output.set(date, { ...(output.get(date) || {} as CcmsImportRow), ...row });
    }
  }
  return { rows: Array.from(output.values()).sort((a,b) => a.date.localeCompare(b.date)), tableCount: snapshot.tables?.length || 0, ignoredRows };
}
