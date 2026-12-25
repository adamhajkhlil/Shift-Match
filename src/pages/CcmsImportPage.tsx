import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { CapacitorPluginMlKitTextRecognition } from '@pantrist/capacitor-plugin-ml-kit-text-recognition';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import {
  applyReread, isDuration, makeBlueProbe, mergeRows, parseCcmsPhoto, readTimes, rowProblems, rowStrip, statusOf, toMinutes,
  type OcrBox, type ReviewRow,
} from '../utils/ccmsParser';

const pad = (n: number) => String(n).padStart(2, '0');
const datesBetween = (start: string, end: string) => {
  const out: string[] = [];
  const d = new Date(start + 'T12:00:00Z');
  const last = new Date(end + 'T12:00:00Z');
  while (d <= last) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
const buildCalendarMonths = (dates: string[]) => {
  const groups = new Map<string, string[]>();
  dates.forEach(date => {
    const key = date.slice(0, 7);
    groups.set(key, [...(groups.get(key) || []), date]);
  });
  return [...groups.entries()].map(([key, monthDates]) => {
    const [year, month] = key.split('-').map(Number);
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells: (string | null)[] = Array(firstWeekday).fill(null);
    for (let day = 1; day <= dayCount; day++) {
      const date = key + '-' + pad(day);
      cells.push(monthDates.includes(date) ? date : null);
    }
    while (cells.length % 7) cells.push(null);
    return { key, label: new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), cells };
  });
};
const fromMinutes = (v: number) => pad(Math.floor(v / 60)) + ':' + pad(v % 60);
const scheduledNetFromTimes = (times: string[]) => {
  if (times.length !== 2) return 0;
  const start = toMinutes(times[0]);
  let end = toMinutes(times[1]);
  if (end <= start) end += 1440;
  const span = end - start;
  return Math.max(0, span - (span > 7 * 60 ? 60 : 0));
};
const formatTimeDigits = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 4);
  return digits.length <= 2 ? digits : digits.slice(0, 2) + ':' + digits.slice(2);
};
const timeInputProps = { inputMode: 'numeric' as const, maxLength: 5, onFocus: (event: any) => event.currentTarget.select() };

/** Draws the photo (the original file is never modified) at a size suited to on-device OCR. */
const toCanvas = async (file: File): Promise<HTMLCanvasElement> => {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('Could not read this photo. Please retake it as a JPG or choose another image.'); }
  try {
    const scale = 3000 / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the photo for analysis.');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { bitmap.close(); }
};

const cropCanvas = (source: HTMLCanvasElement, x: number, y: number, w: number, h: number, zoom: number, filter = 'none') => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * zoom);
  canvas.height = Math.round(h * zoom);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the photo for analysis.');
  ctx.filter = filter;
  ctx.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
  return canvas;
};

/** Free on-device OCR (Google ML Kit). Returns word boxes in the coordinates of the full photo. */
const readText = async (canvas: HTMLCanvasElement, dx = 0, dy = 0, zoom = 1): Promise<OcrBox[]> => {
  const base64Image = canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  const result = await CapacitorPluginMlKitTextRecognition.detectText({ base64Image });
  const boxes: OcrBox[] = [];
  for (const block of result.blocks || []) for (const line of block.lines || []) {
    for (const item of line.elements?.length ? line.elements : [line]) {
      const b = item.boundingBox;
      boxes.push({ text: item.text, left: b.left / zoom + dx, right: b.right / zoom + dx, top: b.top / zoom + dy, bottom: b.bottom / zoom + dy });
    }
  }
  return boxes;
};

const analysePhoto = async (file: File, photo: number, start: string, end: string): Promise<ReviewRow[]> => {
  if (!Capacitor.isNativePlatform()) throw new Error('Free on-device CCMS reading is available in the installed Android app. No paid AI request was made.');
  const canvas = await toCanvas(file);
  const { width, height } = canvas;
  const probe = makeBlueProbe(canvas.getContext('2d')!.getImageData(0, 0, width, height));
  const boxes = await readText(canvas);
  let rows = parseCcmsPhoto(boxes, width, height, start, end, probe);
  if (!rows.length) throw new Error('No dates were recognised. The Date column must be visible in the photo.');

  // Second look, zoomed in, only at the rows that were not read cleanly.
  for (const row of rows.filter(r => r.issues.length)) {
    const strip = rowStrip(row, width, height);
    const zoomed: OcrBox[] = [];
    for (const [from, to] of [[0, 0.62], [0.55, 1]]) {
      const x = Math.round(width * from);
      const part = cropCanvas(canvas, x, strip.top, Math.round(width * (to - from)), strip.height, 2, 'grayscale(1) contrast(1.4)');
      const found = await readText(part, x, strip.top, 2);
      zoomed.push(...found.filter(n => !zoomed.some(o => Math.abs(o.left - n.left) < 8 && Math.abs(o.top - n.top) < 8)));
    }
    const outside = boxes.filter(b => { const y = (b.top + b.bottom) / 2; return y < strip.top || y > strip.top + strip.height; });
    rows = applyReread(rows, parseCcmsPhoto([...outside, ...zoomed], width, height, start, end, probe).find(r => r.date === row.date));
  }
  // A missing OCR schedule is NOT proof of a rest day. Keep the uncertainty visible;
  // the weekly schedule template and the employee's explicit status confirmation resolve it.
  return rows.map(r => ({ ...r, photo }));
};

const CCMS_PHOTO_DB = 'shiftmatch-ccms-photo-cache';
const CCMS_PHOTO_STORE = 'photos';
const openCcmsPhotoDb = () => new Promise<IDBDatabase>((resolve,reject) => {
  const request=indexedDB.open(CCMS_PHOTO_DB,1);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(CCMS_PHOTO_STORE))db.createObjectStore(CCMS_PHOTO_STORE,{keyPath:'id'});};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error||new Error('Could not open local CCMS photo storage.'));
});
const persistCcmsPhotos = async(files:File[]) => {
  const db=await openCcmsPhotoDb();
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(CCMS_PHOTO_STORE,'readwrite');
    const store=tx.objectStore(CCMS_PHOTO_STORE);
    store.clear();
    files.forEach((file,index)=>store.put({id:String(index),name:file.name,type:file.type,blob:file}));
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error||new Error('Could not save CCMS photos on this phone.'));
    tx.onabort=()=>reject(tx.error||new Error('Local CCMS photo save was cancelled.'));
  });
  db.close();
};
const restoreCcmsPhotos = async():Promise<File[]> => {
  const db=await openCcmsPhotoDb();
  const items=await new Promise<any[]>((resolve,reject)=>{
    const tx=db.transaction(CCMS_PHOTO_STORE,'readonly');
    const request=tx.objectStore(CCMS_PHOTO_STORE).getAll();
    request.onsuccess=()=>resolve(request.result||[]);
    request.onerror=()=>reject(request.error||new Error('Could not restore saved CCMS photos.'));
  });
  db.close();
  return items.sort((a,b)=>String(a.id).localeCompare(String(b.id),undefined,{numeric:true})).map(item=>new File([item.blob],item.name||'ccms-photo.jpg',{type:item.type||'image/jpeg'}));
};
const clearCcmsPhotos = async() => {
  const db=await openCcmsPhotoDb();
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(CCMS_PHOTO_STORE,'readwrite');
    tx.objectStore(CCMS_PHOTO_STORE).clear();
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error||new Error('Could not clear saved CCMS photos.'));
  });
  db.close();
};

const monthDefault = '2026-12';
export function CcmsImportPage() {
  const { user } = useAuth();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const reviewTimeRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [period,setPeriod]=useState(monthDefault);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [detected, setDetected] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState(0);
  const [analysed, setAnalysed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [analysisErrors, setAnalysisErrors] = useState<string[]>([]);
  const [lateReviewed, setLateReviewed] = useState(false);
  const [leaveReviewed, setLeaveReviewed] = useState(false);
  const [leaveDates, setLeaveDates] = useState<string[]>([]);
  const [lateValues, setLateValues] = useState<Record<string, string>>({});
  const [selectedLateDate, setSelectedLateDate] = useState('');
  const [leaveAnswer, setLeaveAnswer] = useState<'yes' | 'no' | ''>('');
  const [approved, setApproved] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [crop, setCrop] = useState<{ date: string; url: string } | null>(null);
  const [savedPhotos, setSavedPhotos] = useState<File[]>([]);
  const [photoCacheReady, setPhotoCacheReady] = useState(false);
  const range=useMemo(()=>{
    const [y,m]=period.split('-').map(Number);
    const start=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,10);
    const end=new Date(Date.UTC(y,m-1,22)).toISOString().slice(0,10);
    return {start,end,dates:datesBetween(start,end)};
  },[period]);
  const missing = range.dates.filter(d => !detected.includes(d));
  const orderedRows = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const lateEligibleRows = orderedRows.filter(r => statusOf(r) !== 'Repos');
  const leaveCalendarMonths = useMemo(() => buildCalendarMonths(range.dates), [range.dates]);
  const toReview = orderedRows.filter(r => rowProblems(r).length);
  const covered = orderedRows.length - toReview.length;
  const extractedMinutes = rows.reduce((sum, r) => sum + (isDuration(r.worked) ? toMinutes(r.worked!) : 0), 0);
  const badLate = Object.values(lateValues).some(v => v && !isDuration(v));
  const ready = orderedRows.length === range.dates.length && !toReview.length && lateReviewed && leaveReviewed && !badLate;

  useEffect(() => {
    let active = true;
    restoreCcmsPhotos().then(files => {
      if (!active) return;
      if (files.length) { setSavedPhotos(files); setMessage(files.length + ' saved photo(s) restored. Tap Analyse to rebuild the review.'); }
      setPhotoCacheReady(true);
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : String(e)); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!photoCacheReady) return;
    const task = savedPhotos.length ? persistCcmsPhotos(savedPhotos) : clearCcmsPhotos();
    void task.catch(e => setError(e instanceof Error ? e.message : 'Could not update the local CCMS photo cache.'));
  }, [savedPhotos, photoCacheReady]);

  const resetResults = () => {
    setRows([]); setDetected([]); setDuplicates(0); setAnalysed(0); setAnalysisErrors([]);
    setLateReviewed(false); setLeaveReviewed(false); setLeaveAnswer(''); setSelectedLateDate(''); setLeaveDates([]); setReviewOpen(false); setApproved(false); setCrop(null); setError(''); setMessage('');
  };
  const queuePhoto = (file: File) => { setSavedPhotos(current => [...current, file]); setApproved(false); setError(''); };

  const analyseAll = async () => {
    if (!savedPhotos.length || busy) return;
    resetResults(); setBusy(true); setProgress(0);
    let all: ReviewRow[] = [];
    let ok = 0, readings = 0;
    const found = new Set<string>(), failures: string[] = [];
    for (let i = 0; i < savedPhotos.length; i++) {
      try {
        const result = await analysePhoto(savedPhotos[i], i, range.start, range.end);
        result.forEach(r => found.add(r.date));
        readings += result.length; ok++;
        all = mergeRows(all, result);
      } catch (e) { failures.push('Photo ' + (i + 1) + ': ' + (e instanceof Error ? e.message : String(e))); }
      setProgress(i + 1);
    }
    // In a complete Monday–Sunday week, six clear scheduled days establish the remaining 00:00/no-schedule day as the weekly rest day.
    const byWeek = new Map<string, ReviewRow[]>();
    for (const row of all) {
      const d = new Date(row.date + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const monday = d.toISOString().slice(0, 10);
      byWeek.set(monday, [...(byWeek.get(monday) || []), row]);
    }
    for (const [monday, weekRows] of byWeek) {
      // A CCMS row explicitly marked "No schedule" (or with an all-zero schedule)
      // cannot be an absence. Assume at most two such days are weekly rest days.
      // If there are more than two, leave them unresolved so the employee can
      // confirm which are Repos and which are Congé in the review selector.
      const noScheduleRows = weekRows.filter(row => row.offDay && row.times.length === 0);
      if (noScheduleRows.length <= 2) {
        for (const row of noScheduleRows) {
          row.choice = 'Repos';
          row.issues = row.issues.filter(issue => !/Schedule not read reliably|Enter the schedule start and end times/.test(issue));
        }
      } else {
        for (const row of noScheduleRows) {
          row.offDay = false;
          row.choice = '';
          row.issues = [
            ...row.issues.filter(issue => !/More than 2 no-schedule days/.test(issue)),
            'More than 2 no-schedule days this week: confirm Repos or Congé',
          ];
        }
      }

      // A complete week with six clearly scheduled days confirms its remaining rest day.
      const sundayDate = new Date(monday + 'T12:00:00Z');
      sundayDate.setUTCDate(sundayDate.getUTCDate() + 6);
      const sunday = sundayDate.toISOString().slice(0, 10);
      if (monday < range.start || sunday > range.end || weekRows.length !== 7) continue;
      if (weekRows.filter(r => r.times.length === 2 && !r.offDay).length !== 6) continue;
      for (const row of weekRows) {
        if (!row.times.length && row.worked === '00:00' && !row.issues.some(issue => /More than 2 no-schedule days/.test(issue))) {
          row.offDay = true;
          row.choice = 'Repos';
          row.issues = row.issues.filter(issue => !/Schedule not read reliably|Enter the schedule start and end times/.test(issue));
        }
      }
    }
    // Reuse a consistent exact schedule from another day in the same Monday-Sunday week.
    // Never infer a schedule for a row already identified as a rest day.
    const weekly = new Map<string, ReviewRow[]>();
    for (const row of all) {
      const d = new Date(row.date + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const key = d.toISOString().slice(0, 10);
      weekly.set(key, [...(weekly.get(key) || []), row]);
    }
    for (const weekRows of weekly.values()) {
      const known = [...new Set(weekRows.filter(row => !row.offDay && row.times.length === 2).map(row => row.times.join('|')))];
      if (known.length !== 1) continue;
      const template = known[0].split('|');
      for (const row of weekRows) {
        if (row.offDay || row.times.length === 2) continue;
        const hasEvidenceOfScheduledDay = (row.worked !== null && row.worked !== '00:00') || (row.choice !== undefined && row.choice !== '' && row.choice !== 'Repos');
        if (!hasEvidenceOfScheduledDay) continue;
        row.times = template;
        row.scheduleText = template.join(' ');
        row.issues = row.issues.filter(issue => !/Schedule not read reliably/.test(issue));
      }
    }
    setRows(all); setDetected([...found]); setDuplicates(readings - found.size); setAnalysed(ok); setAnalysisErrors(failures);
    setMessage(ok + ' of ' + savedPhotos.length + ' photo(s) analysed. All photos are kept on this phone.');
    setBusy(false);
  };

  const patchRow = (date: string, change: Partial<ReviewRow>) => {
    setReviewOpen(false);
    setRows(current => current.map(r => r.date === date ? { ...r, ...change } : r));
  };
  const patchScheduleTime = (row: ReviewRow, side: 'start' | 'end', raw: string) => {
    const current = (row.scheduleText ?? row.times.join(' ')).split(/\s+/).filter(Boolean);
    const start = side === 'start' ? formatTimeDigits(raw) : (current[0] || '');
    const end = side === 'end' ? formatTimeDigits(raw) : (current[1] || '');
    const scheduleText = [start, end].filter(Boolean).join(' ');
    const times = readTimes(scheduleText);
    const nextTimes = times.length === 2 ? times : [];
    const monday = new Date(row.date + 'T12:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const weekStart = monday.toISOString().slice(0, 10);
    setReviewOpen(false);
    setRows(current => current.map(item => {
      const d = new Date(item.date + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const sameWeek = d.toISOString().slice(0, 10) === weekStart;
      if (item.date === row.date) return { ...item, scheduleText, times: nextTimes, offDay: false,
        issues: item.issues.filter(i => /Blue Total|Worked time|photos disagree/.test(i)) };
      if (sameWeek && nextTimes.length === 2 && !item.offDay && item.times.length !== 2 &&
          ((item.worked !== null && item.worked !== '00:00') || (item.choice && item.choice !== 'Repos'))) {
        return { ...item, times: nextTimes, scheduleText: nextTimes.join(' '),
          issues: item.issues.filter(i => !/Schedule not read reliably/.test(i)) };
      }
      return item;
    }));
  };
  const focusNextReviewTime = (date: string, field: 'start' | 'end' | 'total') => {
    const index = orderedRows.findIndex(row => row.date === date);
    const next = field === 'start' ? date + '-end' : field === 'end' ? date + '-total' : orderedRows[index + 1] ? orderedRows[index + 1].date + '-start' : null;
    if (next) window.setTimeout(() => reviewTimeRefs.current[next]?.focus(), 30);
  };
  const updateReviewTime = (row: ReviewRow, field: 'start' | 'end' | 'total', raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    if (field === 'start' || field === 'end') patchScheduleTime(row, field, digits);
    else patchRow(row.date, { worked: formatTimeDigits(digits) || null, issues: row.issues.filter(i => !/Blue Total|Worked time/.test(i)) });
    if (digits.length === 4) focusNextReviewTime(row.date, field);
  };
  const updateReviewStatus = (row: ReviewRow, choice: string) => {
    const status = choice as ReviewRow['choice'];
    setReviewOpen(false);
    if (status === 'Congé payé') {
      setLeaveAnswer('yes');
      setLeaveDates(current => current.includes(row.date) ? current : [...current, row.date].sort());
      setLeaveReviewed(false);
    } else {
      setLeaveDates(current => current.filter(date => date !== row.date));
    }
    setRows(current => {
      const d = new Date(row.date + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const weekStart = d.toISOString().slice(0, 10);
      const weekRows = current.filter(item => {
        const day = new Date(item.date + 'T12:00:00Z');
        day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
        return day.toISOString().slice(0, 10) === weekStart && !item.offDay && item.times.length === 2;
      });
      const schedules = [...new Set(weekRows.map(item => item.times.join('|')))];
      const inferredSchedule = schedules.length === 1 ? schedules[0].split('|') : [];
      return current.map(item => {
        if (item.date !== row.date) return item;
        const times = item.times.length === 2 ? item.times : (status !== 'Repos' ? inferredSchedule : []);
        return {
          ...item, choice: status === 'Congé payé' ? '' : status, offDay: status === 'Repos',
          times, scheduleText: times.length === 2 ? times.join(' ') : item.scheduleText,
          ...(status === 'Absent' || status === 'Repos' ? { worked: '00:00' } : {}),
          issues: times.length === 2 ? item.issues.filter(issue => !/Schedule not read reliably/.test(issue)) : item.issues,
        };
      });
    });
  };
  const addByHand = (date: string) => setRows(current => current.some(r => r.date === date) ? current
    : [...current, { date, times: [], offDay: false, worked: null, issues: [], y: 0, photo: -1, manual: true }]);
  const showPhoto = async (row: ReviewRow) => {
    try {
      const canvas = await toCanvas(savedPhotos[row.photo]);
      const strip = rowStrip(row, canvas.width, canvas.height);
      const top = Math.max(0, strip.top - strip.height / 2);
      const part = cropCanvas(canvas, 0, top, canvas.width, Math.min(canvas.height - top, strip.height * 2), 0.8);
      setCrop({ date: row.date, url: part.toDataURL('image/jpeg', 0.9) });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const takePhoto=async()=>{
    if(busy)return;
    if(!Capacitor.isNativePlatform()){cameraInputRef.current?.click();return;}
    setBusy(true);setError('');
    try{const photo=await Camera.getPhoto({quality:100,resultType:CameraResultType.Uri,source:CameraSource.Camera,correctOrientation:true,saveToGallery:false});if(!photo.webPath)throw new Error('The camera did not return a photo.');const response=await fetch(photo.webPath);if(!response.ok)throw new Error('Could not read the captured photo.');const blob=await response.blob();queuePhoto(new File([blob],'ccms-'+Date.now()+'.'+(photo.format||'jpg'),{type:blob.type||'image/jpeg'}));}
    catch(e){setError(e instanceof Error?e.message:'Could not open the phone camera.');}finally{setBusy(false);}
  };
  const submit=async()=>{
    if(!user)return;
    if(!ready)return;
    setBusy(true);setError('');
    try{
      const sb=requireSupabase();
      const {data:existing,error:readError}=await sb.from('pay_simulator_months').select('payload').eq('user_id',user.id).eq('period_key',period).maybeSingle();
      if(readError)throw readError;
      const payload=(existing?.payload||{}) as any;
      const oldDays=Array.isArray(payload.days)?payload.days:[];
      const dayMap=new Map(oldDays.map((d:any)=>[d.date,d]));
      orderedRows.forEach(r => {
        const status = leaveDates.includes(r.date) ? 'Congé payé' : statusOf(r);
        const working = status !== 'Repos' && r.times.length === 2;
        dayMap.set(r.date, {
          ...(dayMap.get(r.date) || {}), date: r.date, status,
          // Days off use the same placeholder hours as the rest of the simulator, which ignores them.
          shiftStart: working ? r.times[0] : '08:00',
          shiftEnd: working ? r.times[1] : '17:00',
          worked: r.worked!.padStart(5, '0'),
          delay: (lateValues[r.date] || '00:00').padStart(5, '0'),
          ccmsScheduleSegments: working ? [r.times[0] + '–' + r.times[1]] : [],
          ccmsImportedAt: new Date().toISOString(),
        });
      });
      const days=[...dayMap.values()].sort((a:any,b:any)=>String(a.date).localeCompare(String(b.date)));
      const next={...payload,period,days,settings:payload.settings||undefined,ccmsImport:{start:range.start,end:range.end,extractedWorkedTotal:fromMinutes(extractedMinutes),leaveDates,submittedAt:new Date().toISOString()}};
      const {error:saveError}=await sb.from('pay_simulator_months').upsert({
        user_id:user.id,period_key:period,period_start:period+'-01',
        period_end:new Date(Number(period.slice(0,4)),Number(period.slice(5,7)),0).toISOString().slice(0,10),payload:next,updated_at:new Date().toISOString()
      },{onConflict:'user_id,period_key'});
      if(saveError)throw saveError;
      setApproved(true);setMessage('Verified CCMS pointage saved to your ShiftMatch account.');setSavedPhotos([]);setCrop(null);await clearCcmsPhotos();
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  };
  return <main className="min-h-screen -m-4 sm:-m-6 bg-slate-950 text-slate-100 p-4 sm:p-6 space-y-5">
    <div><Link to="/pay-simulator" className="text-xs text-amber-300 hover:underline">← Back to Pay Simulator</Link><section className="mt-3 rounded-2xl border-2 border-amber-400 bg-gradient-to-br from-amber-950 via-slate-900 to-slate-900 p-5 sm:p-6 shadow-xl shadow-amber-950/30"><p className="text-xs sm:text-sm font-black uppercase tracking-[.18em] text-amber-300">Important · Automatic pointage and payroll</p><h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-white">Import your working times from CCMS</h1><p className="mt-2 text-sm sm:text-base leading-relaxed text-slate-200">Take photos of your CCMS records. ShiftMatch reads the dates and working times and adds them directly to your daily pointage. Your salary, bonuses and work statistics are then calculated automatically from those imported hours, without entering every day manually.</p><div className="mt-4 rounded-xl border border-amber-300/40 bg-black/25 p-3"><div className="font-bold text-amber-200">Daily pointage · TP payroll cycle</div><div className="mt-1 text-lg font-extrabold text-white">CCMS photos → automatic pointage → payroll calculations</div><p className="mt-1 text-sm text-slate-200">Importing your CCMS records is the essential first step: it fills your daily working times and gives ShiftMatch the data needed to calculate your pay and statistics accurately.</p></div></section></div>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">1. Select the payroll month</h2>
      <label className="block"><span className="label-text">Month being imported</span><input className="input-field max-w-xs" type="month" value={period} onChange={e=>{setPeriod(e.target.value);resetResults();setSavedPhotos([]);setLateValues({});}}/></label>
      <div className="rounded-xl bg-slate-950 p-3"><div className="text-xs text-slate-400">Select this exact date range in CCMS</div><div className="mt-1 text-xl font-bold tabular-nums">{range.start} → {range.end}</div><p className="text-xs text-slate-500 mt-1">Includes the previous calendar month for LLS and the 23rd–22nd TP payroll cycle.</p></div>
      <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-300"><li>Set Start Date to <b>{range.start}</b> and End Date to <b>{range.end}</b> in CCMS.</li><li>Capture the table from top to bottom, picture by picture, without skipping rows.</li><li>Keep the Date column and the blue column in every picture. Headings are only needed if your screen shows them.</li></ol>
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">2. Capture CCMS table pictures</h2><span className="text-xs text-slate-400">{savedPhotos.length} captured · {analysed} analysed</span></div>
      <p className="text-sm text-slate-400">Take all overlapping photos first. Analyse them together when finished.</p>
      <button type="button" disabled={busy} onClick={() => void takePhoto()} className="w-full rounded-xl border-2 border-amber-400 bg-amber-500 px-5 py-4 text-center text-lg font-extrabold text-slate-950 disabled:opacity-50">📷 Take photo</button>
      <input ref={cameraInputRef} className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) queuePhoto(f); e.currentTarget.value = ''; }} />
      <label className="block rounded-xl border border-slate-600 bg-slate-950 p-3 text-center cursor-pointer"><span className="font-semibold text-slate-200">Choose from gallery</span><input className="sr-only" type="file" accept="image/*" multiple disabled={busy} onChange={e => { Array.from(e.currentTarget.files || []).forEach(queuePhoto); e.currentTarget.value = ''; }} /></label>
      <button type="button" disabled={busy || !savedPhotos.length} onClick={() => void analyseAll()} className="btn-secondary w-full disabled:opacity-40">{busy ? 'Analysing ' + progress + ' / ' + savedPhotos.length + '…' : (analysed ? 'Re-analyse' : 'Analyse') + ' saved photos (' + savedPhotos.length + ')'}</button>
      {savedPhotos.length > 0 && <button type="button" disabled={busy} onClick={() => { if (window.confirm('Delete all saved CCMS photos?')) { resetResults(); setSavedPhotos([]); } }} className="text-xs text-slate-400 underline">Delete saved photos and start again</button>}
      <div className="grid grid-cols-3 gap-2 text-center">{([[range.dates.length, 'Dates expected'], [detected.length, 'Dates detected'], [covered, 'Dates complete'], [missing.length, 'Dates not detected'], [toReview.length, 'Rows to review'], [duplicates, 'Duplicate rows']] as const).map(([n, label]) => <div key={label} className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{n}</b><div className="text-[10px] text-slate-500">{label}</div></div>)}</div>
      {analysed > 0 && !missing.length && <p className="text-sm text-emerald-300">Every date in the range was detected in your photos.</p>}
      {analysed > 0 && missing.length > 0 && <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3"><b className="text-amber-200 text-sm">Not detected: {missing.length} date(s)</b><p className="text-xs text-slate-400 mt-1">Add a photo of these rows, or tap a date to type it in.</p><div className="mt-2 flex flex-wrap gap-2">{missing.map(d => <button key={d} type="button" onClick={() => addByHand(d)} className="rounded-lg border border-amber-700 px-2 py-1 text-xs tabular-nums">{d}</button>)}</div></div>}
      {analysisErrors.length > 0 && <div className="rounded-lg border border-red-800 bg-red-950/30 p-3 text-xs text-red-200">{analysisErrors.map((x, i) => <p key={i}>{x}</p>)}</div>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">3. Review extracted pointage</h2>
      <p className="text-xs text-slate-400">Enter times as HHMM or HH:MM. When four digits are entered, focus moves to the next time automatically. Confirm each day's status. If a clear schedule is found on another day of the same week, it is copied to days with missing schedule times (rest days are never filled).</p>
      {orderedRows.map(r => {
        const problems = rowProblems(r);
        return <div key={r.date} className={'rounded-lg border p-2 text-xs space-y-2 ' + (problems.length ? 'border-amber-700 bg-amber-950/20' : 'border-slate-800')}>
          <div className="flex justify-between gap-2"><b className="tabular-nums">{r.date}</b><span className={problems.length ? 'text-amber-300' : 'text-emerald-300'}>{problems.length ? 'Check needed' : 'Reviewed'}</span></div>
          <div className="grid grid-cols-3 gap-2">
            <input {...timeInputProps} ref={el => { reviewTimeRefs.current[r.date + '-start'] = el; }} aria-label={'Shift start ' + r.date} className="input-field min-w-0 text-xs text-center tabular-nums" placeholder="Start" value={(r.scheduleText ?? r.times.join(' ')).split(/\s+/)[0] || ''} onChange={e => updateReviewTime(r, 'start', e.target.value)} />
            <input {...timeInputProps} ref={el => { reviewTimeRefs.current[r.date + '-end'] = el; }} aria-label={'Shift end ' + r.date} className="input-field min-w-0 text-xs text-center tabular-nums" placeholder="End" value={(r.scheduleText ?? r.times.join(' ')).split(/\s+/)[1] || ''} onChange={e => updateReviewTime(r, 'end', e.target.value)} />
            <input {...timeInputProps} ref={el => { reviewTimeRefs.current[r.date + '-total'] = el; }} aria-label={'Blue Total ' + r.date} className="input-field min-w-0 text-xs text-center tabular-nums" placeholder="Total" value={r.worked || ''} onChange={e => updateReviewTime(r, 'total', e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] text-slate-400" htmlFor={'ccms-status-' + r.date}>Confirm status</label>
            <select id={'ccms-status-' + r.date} className="input-field flex-1 min-w-0 py-2 text-xs" value={leaveDates.includes(r.date) ? 'Congé payé' : statusOf(r)} onChange={e => updateReviewStatus(r, e.target.value)}>
              <option value="">Choose status…</option>
              {(['Présent','Absent','Repos','Congé payé','Congé maladie'] as const).map(status => <option key={status} value={status}>{status}</option>)}
            </select>
            {statusOf(r) === 'Présent' && r.times.length === 2 && isDuration(r.worked) && <span className="text-[11px] font-semibold text-red-300">Missing: {fromMinutes(Math.max(0, scheduledNetFromTimes(r.times) - toMinutes(r.worked!)))}</span>}
          </div>
          {problems.map(p => <p key={p} className="text-amber-200">{p}</p>)}
          <div className="flex gap-3">{r.photo >= 0 && <button type="button" onClick={() => void showPhoto(r)} className="underline">Show in photo</button>}{r.issues.length > 0 && <button type="button" onClick={() => patchRow(r.date, { issues: [] })} className="underline">I checked: values are correct</button>}</div>
          {crop?.date === r.date && <div className="overflow-x-auto"><img src={crop.url} alt={'CCMS row ' + r.date} className="max-w-none w-[1200px]" /></div>}
        </div>;
      })}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">4. Late delay</h2>
      <p className="text-sm text-slate-400">Choose only the date(s) when you were late. Enter the total delay for that day, including both arrival and return from lunch. For example, 0013 becomes 00:13 (13 minutes total). The value is saved automatically.</p>
      <label className="block space-y-1"><span className="text-xs text-slate-400">Date with a delay</span><select className="input-field w-full" value={selectedLateDate} onChange={e => setSelectedLateDate(e.target.value)}><option value="">Select a date…</option>{lateEligibleRows.map(r => <option key={r.date} value={r.date}>{r.date}{lateValues[r.date] ? ' · ' + lateValues[r.date] : ''}</option>)}</select></label>
      {selectedLateDate && <div className="flex items-center gap-2"><input {...timeInputProps} aria-label={'Total delay ' + selectedLateDate} className="input-field min-w-0 flex-1 text-center tabular-nums" placeholder="00:00" value={lateValues[selectedLateDate] || ''} onChange={e => setLateValues(v => ({ ...v, [selectedLateDate]: formatTimeDigits(e.target.value) }))} /><button type="button" aria-label={'Delete delay for ' + selectedLateDate} title="Delete this delay" onClick={() => setLateValues(v => { const next = { ...v }; delete next[selectedLateDate]; return next; })} className="rounded-md border border-red-700 px-3 py-2 text-xs font-bold text-red-300">× Delete</button></div>}
      {Object.entries(lateValues).filter(([, value]) => !!value).length > 0 && <div className="flex flex-wrap gap-2">{Object.entries(lateValues).filter(([, value]) => !!value).sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => <span key={date} className="rounded-lg bg-slate-950 px-2 py-1 text-xs tabular-nums">{date}: {value}</span>)}</div>}
      {badLate && <p className="text-xs text-amber-300">Late durations must be written as HH:MM.</p>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">5. Work leave</h2>
      <p className="text-sm text-slate-400">Your normal week has 6 working days and 1 day off. If you had work leave during this period, choose Yes and tap each leave date in the calendar. Selected days turn green.</p>
      <div className="space-y-2"><b className="text-sm">Did you have work leave during these dates?</b><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => { setLeaveAnswer('yes'); setLeaveReviewed(false); }} className={'rounded-lg border px-3 py-2 text-sm font-semibold ' + (leaveAnswer === 'yes' ? 'border-emerald-400 bg-emerald-900/40 text-emerald-200' : 'border-slate-600 bg-slate-950 text-slate-300')}>Yes</button><button type="button" onClick={() => { setLeaveAnswer('no'); setLeaveDates([]); setLeaveReviewed(true); }} className={'rounded-lg border px-3 py-2 text-sm font-semibold ' + (leaveAnswer === 'no' ? 'border-emerald-400 bg-emerald-900/40 text-emerald-200' : 'border-slate-600 bg-slate-950 text-slate-300')}>No</button></div></div>
      {leaveAnswer === 'yes' && <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-3">
        <div className="text-xs text-slate-400">Tap any date in this period to mark or unmark work leave. Rest days can also be selected. Green days are selected.</div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-500">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day => <span key={day} className="py-1">{day}</span>)}</div>
        {leaveCalendarMonths.map(month => <div key={month.key} className="space-y-2"><div className="text-sm font-bold text-slate-200">{month.label}</div><div className="grid grid-cols-7 gap-1">{month.cells.map((date, index) => {
          const selectable = !!date;
          const selected = !!date && leaveDates.includes(date);
          return <button key={date || 'blank-' + month.key + '-' + index} type="button" disabled={!selectable} aria-pressed={selected} onClick={() => { if (!date) return; setLeaveDates(v => selected ? v.filter(d => d !== date) : [...v, date].sort()); if (selected) setRows(current => current.map(row => row.date === date && row.choice === 'Congé payé' ? { ...row, choice: '' } : row)); setLeaveReviewed(false); }} className={'min-h-9 rounded-md text-xs tabular-nums ' + (selected ? 'bg-emerald-500 font-bold text-slate-950' : selectable ? 'border border-slate-700 bg-slate-900 text-slate-200' : 'bg-slate-900/40 text-slate-700')}>{date ? Number(date.slice(-2)) : ''}</button>;
        })}</div></div>)}
        {leaveDates.length > 0 && <p className="text-xs text-emerald-300">{leaveDates.length} leave date(s) selected: {leaveDates.join(', ')}</p>}
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={leaveReviewed} onChange={e => setLeaveReviewed(e.target.checked)} /> I confirm the selected leave dates.</label>
      </div>}
      </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">6. Review &amp; submission</h2>
      <div className="flex justify-between text-sm"><span className="text-slate-400">Sum of daily blue Total values</span><b className="tabular-nums">{fromMinutes(extractedMinutes)}</b></div>
      {error && <p role="alert" className="rounded-lg bg-red-950/40 p-3 text-sm text-red-300">{error}</p>}{message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
      {!ready && <p className="text-xs text-amber-300">Submission stays locked until every date is complete, late arrivals are reviewed, and leave is confirmed.</p>}
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={lateReviewed} onChange={e => setLateReviewed(e.target.checked)} className="mt-0.5" /> I entered all late dates; all other dates have 00:00 delay.</label>
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={reviewOpen} onChange={e => setReviewOpen(e.target.checked)} className="mt-0.5" /> I reviewed the daily results and approve saving this pointage.</label>
      <button type="button" disabled={!ready || !reviewOpen || busy || approved} onClick={() => void submit()} className="btn-primary w-full disabled:opacity-40">{busy ? 'Please wait…' : approved ? 'Submitted and saved' : 'Confirm & submit pointage'}</button>
    </section>
  </main>;
}