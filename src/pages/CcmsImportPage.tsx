import { useMemo, useRef, useState } from 'react';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { CapacitorPluginMlKitTextRecognition } from '@pantrist/capacitor-plugin-ml-kit-text-recognition';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';

type CcmsDay = {
  date: string;
  scheduleStart: string | null;
  scheduleEnd: string | null;
  scheduleSegments: string[];
  scheduledHours: string | null;
  worked: string | null;
  exemption: string | null;
  dailyTotal: string | null;
  status: string | null;
  confidence: number;
  needsReview: boolean;
  note: string | null;
};
const pad = (n:number) => String(n).padStart(2,'0');
const datesBetween = (start:string,end:string) => {
  const out:string[]=[]; const d=new Date(start+'T12:00:00Z'); const last=new Date(end+'T12:00:00Z');
  while(d<=last){out.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()+1);}
  return out;
};
const toMinutes = (v:string|null) => { if(!v)return 0; const m=v.match(/(\d{1,3})\s*:\s*(\d{2})/); return m?Number(m[1])*60+Number(m[2]):0; };
const fromMinutes = (v:number) => pad(Math.floor(v/60))+':'+pad(v%60);
const imageData = async(file:File):Promise<string>=>{
  let bitmap:ImageBitmap;
  try{bitmap=await createImageBitmap(file);}catch{throw new Error('Could not read this photo. Please retake it as a JPG or choose another image.');}
  try{
    const maxSide=1600;
    const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('Could not prepare the photo for analysis.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    let quality=0.68;
    let data=canvas.toDataURL('image/jpeg',quality);
    while(data.length>3_500_000&&quality>0.42){quality-=0.08;data=canvas.toDataURL('image/jpeg',quality);}
    if(data.length>3_500_000)throw new Error('Photo is still too large after compression. Please crop the table area and retake it.');
    return data;
  }finally{bitmap.close();}
};

type OcrToken = { text: string; x: number; y: number; h: number };
const parseCcmsOfflineOcr = async (dataUrl: string, start: string, end: string) => {
  const base64 = dataUrl.split(',')[1];
  if (!base64) throw new Error('Could not prepare this photo for free on-device reading.');
  const result = await CapacitorPluginMlKitTextRecognition.detectText({ base64Image: base64 });
  const tokens: OcrToken[] = [];
  for (const block of result.blocks || []) {
    for (const line of block.lines || []) {
      if (line.elements?.length) {
        for (const el of line.elements) {
          const b = el.boundingBox;
          tokens.push({ text: el.text, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, h: Math.max(1, b.bottom - b.top) });
        }
      } else {
        const b = line.boundingBox;
        tokens.push({ text: line.text, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, h: Math.max(1, b.bottom - b.top) });
      }
    }
  }
  if (!tokens.length) throw new Error('No readable text found. Retake the photo closer, straight-on and in focus.');
  tokens.sort((a,b)=>a.y-b.y||a.x-b.x);
  const groups: { y:number; tokens:OcrToken[] }[] = [];
  for (const token of tokens) {
    let group = groups.find(g => Math.abs(g.y-token.y) <= Math.max(9, Math.min(20, token.h*0.75)));
    if (!group) { group={y:token.y,tokens:[]}; groups.push(group); }
    group.tokens.push(token);
    group.y=group.tokens.reduce((sum,t)=>sum+t.y,0)/group.tokens.length;
  }
  const normalized = (v:string) => v.replace(/[Oo]/g,'0').replace(/[Il|]/g,'1').replace(/\s*:\s*/g,':').replace(/\s*([/.-])\s*/g,'$1');
  const dateFor = (raw:string) => {
    const iso=raw.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (iso) {
      const value=iso[1]+'-'+pad(Number(iso[2]))+'-'+pad(Number(iso[3]));
      return value>=start&&value<=end?value:null;
    }
    const dm=raw.match(/\b(\d{1,2})[/.\\-](\d{1,2})(?:[/.\\-](\d{2,4}))?\b/);
    if (!dm) return null;
    const day=pad(Number(dm[1])), month=pad(Number(dm[2]));
    const explicit=dm[3] ? (dm[3].length===2?'20'+dm[3]:dm[3]) : '';
    const candidates=datesBetween(start,end).filter(d=>d.slice(8,10)===day&&d.slice(5,7)===month);
    return explicit ? candidates.find(d=>d.slice(0,4)===explicit)||null : candidates[0]||null;
  };
  const timeValues = (raw:string) => [...normalized(raw).matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)].map(m=>pad(Number(m[1]))+':'+m[2]);
  const parsedGroups = groups.map(g=>{
    const sorted=[...g.tokens].sort((a,b)=>a.x-b.x);
    const text=sorted.map(t=>t.text).join(' ');
    return {text, times:timeValues(text), y:g.y};
  });
  const rowMap=new Map<string,CcmsDay>();
  for (const g of parsedGroups) {
    const date=dateFor(normalized(g.text));
    if (!date) continue;
    const times=g.times;
    const scheduleCount=times.length>=7?4:2;
    const scheduleTimes=times.slice(0,Math.min(scheduleCount,times.length));
    const workIndex=scheduleCount;
    const worked=times.length>workIndex+1?times[workIndex]:null;
    const dailyTotal=times.length>=4?times[times.length-1]:null;
    const segments:string[]=[];
    for(let i=0;i+1<scheduleTimes.length;i+=2) segments.push(scheduleTimes[i]+'–'+scheduleTimes[i+1]);
    const status=/holiday|repos|day off|off day|absen/i.test(g.text)?g.text.match(/holiday|repos|day off|off day|absen/i)?.[0]||null:null;
    rowMap.set(date,{
      date,scheduleStart:scheduleTimes[0]||null,scheduleEnd:scheduleTimes[scheduleTimes.length-1]||null,
      scheduleSegments:segments,scheduledHours:null,worked,exemption:null,dailyTotal,status,
      confidence:0.65,needsReview:true,note:'Read locally on this phone. Verify the worked time and daily total against CCMS.'
    });
  }
  const totalGroup=[...parsedGroups].reverse().find(g=>/grand\s*total|period\s*total|overall\s*total|total\s*hours|\btotal\b/i.test(g.text)&&g.times.length);
  const grandTotal=totalGroup?.times[totalGroup.times.length-1]||'';
  return { rows:[...rowMap.values()].sort((a,b)=>a.date.localeCompare(b.date)), grand_total:grandTotal, recognizedText:result.text||'' };
};

const monthDefault = '2026-12';
export function CcmsImportPage() {
  const { user } = useAuth();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [period,setPeriod]=useState(monthDefault);
  const [rows,setRows]=useState<CcmsDay[]>([]);
  const [photos,setPhotos]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [grandTotal,setGrandTotal]=useState('');
  const [totalPhotoDone,setTotalPhotoDone]=useState(false);
  const [captureFinished,setCaptureFinished]=useState(false);
  const [lateReviewed,setLateReviewed]=useState(false);
  const [lateValues,setLateValues]=useState<Record<string,string>>({});
  const [approved,setApproved]=useState(false);
  const [reviewOpen,setReviewOpen]=useState(false);
  const [missingPhoto,setMissingPhoto]=useState<string[]>([]);
  const range=useMemo(()=>{
    const [y,m]=period.split('-').map(Number);
    const start=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,10);
    const end=new Date(Date.UTC(y,m-1,22)).toISOString().slice(0,10);
    return {start,end,dates:datesBetween(start,end)};
  },[period]);
  const seen=new Set(rows.map(r=>r.date));
  const missing=range.dates.filter(d=>!seen.has(d));
  const askMissing=captureFinished&&missing.length>0;
  const extractedMinutes=rows.reduce((sum,r)=>sum+toMinutes(r.dailyTotal||r.worked),0);
  const diff=grandTotal?extractedMinutes-toMinutes(grandTotal):null;
  const orderedRows=[...rows].sort((a,b)=>a.date.localeCompare(b.date));
  const [queuedFiles,setQueuedFiles]=useState<File[]>([]);
  const [analysisProgress,setAnalysisProgress]=useState(0);
  const [analysisTotal,setAnalysisTotal]=useState(0);
  const [analysisErrors,setAnalysisErrors]=useState<string[]>([]);
  const queuePhoto=(file:File)=>{setQueuedFiles(v=>[...v,file]);setCaptureFinished(false);setError('');setMessage('');};
  const analyseOne=async(file:File)=>{
    if(!Capacitor.isNativePlatform())throw new Error('Free on-device CCMS reading is available in the installed Android app. No paid AI request was made.');
    const data=await imageData(file);
    const result=await parseCcmsOfflineOcr(data,range.start,range.end);
    const incoming=result.rows as CcmsDay[];
    if(incoming.length)setRows(current=>{const map=new Map(current.map(r=>[r.date,r]));incoming.forEach(r=>{if(r.date>=range.start&&r.date<=range.end)map.set(r.date,r);});return [...map.values()].sort((x,y)=>x.date.localeCompare(y.date));});
    if(result.grand_total){setGrandTotal(result.grand_total);setTotalPhotoDone(true);}
    if(!incoming.length&&!result.grand_total)throw new Error('The free on-device reader could not find a date row or period total in this photo. No paid API was used. Retake it closer and in focus.');
    return incoming.length;
  };
  const analyseAll=async()=>{
    if(!queuedFiles.length||busy)return;
    setBusy(true);setError('');setMessage('');setAnalysisProgress(0);setAnalysisTotal(queuedFiles.length);setAnalysisErrors([]);
    const files=[...queuedFiles];let ok=0;let rowCount=0;const failures:string[]=[];const failedFiles:File[]=[];
    for(let i=0;i<files.length;i++){try{rowCount+=await analyseOne(files[i]);ok++;}catch(e){failures.push('Photo '+(i+1)+': '+(e instanceof Error?e.message:String(e)));failedFiles.push(files[i]);}setAnalysisProgress(i+1);}
    setPhotos(v=>v+ok);setAnalysisErrors(failures);setQueuedFiles(failedFiles);setCaptureFinished(failedFiles.length===0);
    if(failures.length)setError(failures.length+' of '+files.length+' photo(s) failed. Failed photos are kept so you can retry. '+failures.slice(0,3).join(' | '));
    setMessage(ok+' of '+files.length+' photos analysed · '+rowCount+' date row(s) read'+(failures.length?' · '+failures.length+' failed and kept for retry':''));
    setBusy(false);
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
    if(missing.length||!totalPhotoDone||diff!==0||!lateReviewed||orderedRows.some(r=>r.needsReview||!r.worked))return;
    setBusy(true);setError('');
    try{
      const sb=requireSupabase();
      const {data:existing,error:readError}=await sb.from('pay_simulator_months').select('payload').eq('user_id',user.id).eq('period_key',period).maybeSingle();
      if(readError)throw readError;
      const payload=(existing?.payload||{}) as any;
      const oldDays=Array.isArray(payload.days)?payload.days:[];
      const dayMap=new Map(oldDays.map((d:any)=>[d.date,d]));
      orderedRows.forEach(r=>{
        const segmentTimes=r.scheduleSegments||[];
        const starts=segmentTimes.map(x=>x.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/)?.[0]).filter(Boolean) as string[];
        const late=lateValues[r.date]||'00:00';
        dayMap.set(r.date,{
          ...(dayMap.get(r.date)||{}),date:r.date,
          status:/holiday|off|repos|day off/i.test(r.status||'')?'Repos':/absen|missed|call.?off/i.test(r.status||'')?'Absent':'Présent',
          shiftStart:r.scheduleStart||starts[0]||'08:00',
          shiftEnd:r.scheduleEnd||starts[starts.length-1]||'17:00',
          worked:r.worked||'00:00',delay:late,
          ccmsScheduleSegments:r.scheduleSegments,
          ccmsScheduledHours:r.scheduledHours,
          ccmsDailyTotal:r.dailyTotal,
          ccmsExemption:r.exemption,
          ccmsStatus:r.status,
          ccmsImportedAt:new Date().toISOString()
        });
      });
      const days=[...dayMap.values()].sort((a:any,b:any)=>String(a.date).localeCompare(String(b.date)));
      const next={...payload,period,days,settings:payload.settings||undefined,ccmsImport:{start:range.start,end:range.end,ccmsGrandTotal:grandTotal,extractedTotal:fromMinutes(extractedMinutes),submittedAt:new Date().toISOString()}};
      const {error:saveError}=await sb.from('pay_simulator_months').upsert({
        user_id:user.id,period_key:period,period_start:period+'-01',
        period_end:new Date(Number(period.slice(0,4)),Number(period.slice(5,7)),0).toISOString().slice(0,10),payload:next,updated_at:new Date().toISOString()
      },{onConflict:'user_id,period_key'});
      if(saveError)throw saveError;
      setApproved(true);setMessage('Verified CCMS pointage saved to your ShiftMatch account.');
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  };
  const setLate=(date:string,value:string)=>setLateValues(v=>({...v,[date]:value}));
  const updateRowValue=(date:string,field:'worked'|'dailyTotal',value:string)=>setRows(current=>current.map(r=>{if(r.date!==date)return r;const next={...r,[field]:value||null};const reviewed=!!next.worked&&!!next.dailyTotal;return {...next,needsReview:!reviewed,confidence:reviewed?1:r.confidence,note:reviewed?'Manually checked against CCMS.':r.note};}));
  const ready=missing.length===0&&captureFinished&&totalPhotoDone&&diff===0&&lateReviewed&&orderedRows.length===range.dates.length&&!orderedRows.some(r=>r.needsReview||!r.worked);
  return <main className="min-h-screen -m-4 sm:-m-6 bg-slate-950 text-slate-100 p-4 sm:p-6 space-y-5">
    <div><Link to="/pay-simulator" className="text-xs text-amber-300 hover:underline">← Back to Pay Simulator</Link><section className="mt-3 rounded-2xl border-2 border-amber-400 bg-gradient-to-br from-amber-950 via-slate-900 to-slate-900 p-5 sm:p-6 shadow-xl shadow-amber-950/30"><p className="text-xs sm:text-sm font-black uppercase tracking-[.18em] text-amber-300">Important · Automatic pointage and payroll</p><h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-white">Import your working times from CCMS</h1><p className="mt-2 text-sm sm:text-base leading-relaxed text-slate-200">Take photos of your CCMS records. ShiftMatch reads the dates and working times and adds them directly to your daily pointage. Your salary, bonuses and work statistics are then calculated automatically from those imported hours, without entering every day manually.</p><div className="mt-4 rounded-xl border border-amber-300/40 bg-black/25 p-3"><div className="font-bold text-amber-200">Daily pointage · TP payroll cycle</div><div className="mt-1 text-lg font-extrabold text-white">CCMS photos → automatic pointage → payroll calculations</div><p className="mt-1 text-sm text-slate-200">Importing your CCMS records is the essential first step: it fills your daily working times and gives ShiftMatch the data needed to calculate your pay and statistics accurately.</p></div></section></div>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">1. Select the payroll month</h2>
      <label className="block"><span className="label-text">Month being imported</span><input className="input-field max-w-xs" type="month" value={period} onChange={e=>{setPeriod(e.target.value);setRows([]);setPhotos(0);setQueuedFiles([]);setAnalysisProgress(0);setAnalysisErrors([]);setGrandTotal('');setTotalPhotoDone(false);setCaptureFinished(false);setLateReviewed(false);setApproved(false);setMissingPhoto([]);}}/></label>
      <div className="rounded-xl bg-slate-950 p-3"><div className="text-xs text-slate-400">Select this exact date range in CCMS</div><div className="mt-1 text-xl font-bold tabular-nums">{range.start} → {range.end}</div><p className="text-xs text-slate-500 mt-1">Includes the previous calendar month for LLS and the 23rd–22nd TP payroll cycle.</p></div>
      <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-300"><li>Set Start Date to <b>{range.start}</b> and End Date to <b>{range.end}</b> in CCMS.</li><li>Capture the table from top to bottom, picture by picture, without skipping rows.</li><li>Keep taking pictures until the full table and bottom summary have both appeared. ShiftMatch detects the period grand total automatically from any uploaded picture.</li></ol>
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">2. Capture CCMS table pictures</h2><span className="text-xs text-slate-400">{queuedFiles.length} captured · {photos} analysed</span></div>
      <p className="text-sm text-slate-400">Take all overlapping photos first. Analyse them together when finished.</p>
      <button type="button" disabled={busy} onClick={()=>void takePhoto()} className="w-full rounded-xl border-2 border-amber-400 bg-amber-500 px-5 py-4 text-center text-lg font-extrabold text-slate-950 disabled:opacity-50">📷 Take photo</button>
      <input ref={cameraInputRef} className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)queuePhoto(f);e.currentTarget.value='';}} />
      <label className="block rounded-xl border border-slate-600 bg-slate-950 p-3 text-center cursor-pointer"><span className="font-semibold text-slate-200">Choose from gallery</span><input className="sr-only" type="file" accept="image/*" multiple disabled={busy} onChange={e=>{Array.from(e.currentTarget.files||[]).forEach(queuePhoto);e.currentTarget.value='';}}/></label>
      <div className="grid grid-cols-3 gap-2 text-center"><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{range.dates.length}</b><div className="text-[10px] text-slate-500">Dates expected</div></div><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{seen.size}</b><div className="text-[10px] text-slate-500">Dates read</div></div><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{missing.length}</b><div className="text-[10px] text-slate-500">Missing dates</div></div></div>
      {askMissing&&missing.length>0&&<div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3"><b className="text-amber-200 text-sm">Missing {missing.length} date(s)</b><p className="text-xs text-slate-400 mt-1">Please take another picture showing these missing dates only:</p><p className="text-sm mt-2 tabular-nums">{missing.join(' · ')}</p></div>}
      {queuedFiles.length>0&&<p className="rounded-lg bg-slate-950 p-3 text-sm">{queuedFiles.length} photo(s) ready. Nothing is analysed until Done.</p>}<button type="button" disabled={busy||queuedFiles.length===0} onClick={()=>void analyseAll()} className="btn-secondary w-full disabled:opacity-40">{busy?'Analysing '+analysisProgress+' / '+analysisTotal+'…':'Done — analyse all ('+queuedFiles.length+')'}</button>{analysisErrors.length>0&&<div className="rounded-lg border border-red-800 bg-red-950/30 p-3 text-xs text-red-200">{analysisErrors.map((x,i)=><p key={i}>{x}</p>)}</div>}{captureFinished&&missing.length===0&&<p className="text-sm text-emerald-300">All dates in the selected range are covered.</p>}{missingPhoto.length>0&&<p className="text-xs text-amber-300">Please capture: {missingPhoto.join(', ')}</p>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">3. Automatic CCMS grand-total detection</h2>
      <p className="text-sm text-slate-400">Photos are read on your phone using free offline text recognition. If the bottom summary is not recognised, enter the selected-period grand total exactly as shown in CCMS.</p><label className="block text-sm">CCMS period grand total <input className="input-field mt-1 max-w-xs" placeholder="HH:MM" value={grandTotal} onChange={e=>{setGrandTotal(e.target.value);setTotalPhotoDone(/^\d{1,3}:\d{2}$/.test(e.target.value));}} /></label>
      {grandTotal?<div className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 flex items-center justify-between"><span className="text-sm text-emerald-200">Grand total detected in your uploaded pictures</span><b className="tabular-nums text-emerald-200">{grandTotal}</b></div>:<div className="rounded-lg bg-slate-950 p-3 text-sm text-slate-300">{captureFinished&&missing.length===0?'No grand total was found. Capture the bottom summary and analyse that photo.':'Grand total not detected yet. It will be checked when you analyse the queued pictures.'}</div>}
      {captureFinished&&missing.length===0&&!totalPhotoDone&&<label className="block cursor-pointer rounded-xl border-2 border-sky-400 bg-sky-500 px-4 py-4 text-center font-bold text-slate-950"><span>📷 Add the CCMS bottom-summary picture</span><span className="mt-1 block text-xs font-medium">Uses your phone’s standard camera</span><input className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)queuePhoto(f);e.currentTarget.value='';}}/></label>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">4. Review extracted pointage</h2>
      <div className="overflow-x-auto"><table className="w-full text-xs min-w-[620px]"><thead><tr className="text-left text-slate-500 border-b border-slate-700"><th className="py-2">Date</th><th>Schedule</th><th>Scheduled</th><th>Worked</th><th>Daily total</th><th>OCR check</th></tr></thead><tbody>{orderedRows.map(r=><tr key={r.date} className="border-b border-slate-800"><td className="py-2 tabular-nums">{r.date}</td><td>{r.scheduleSegments?.join(' / ')||[r.scheduleStart,r.scheduleEnd].filter(Boolean).join('–')||'—'}</td><td>{r.scheduledHours||'—'}</td><td><input aria-label={"Worked time "+r.date} className="input-field w-20 text-xs" placeholder="HH:MM" value={r.worked||""} onChange={e=>updateRowValue(r.date,"worked",e.target.value)}/></td><td><input aria-label={"Daily total "+r.date} className="input-field w-20 text-xs" placeholder="HH:MM" value={r.dailyTotal||""} onChange={e=>updateRowValue(r.date,"dailyTotal",e.target.value)}/></td><td className={r.needsReview?'text-amber-300':'text-emerald-300'}>{r.needsReview?'Check needed':Math.round(r.confidence*100)+'%'}</td></tr>)}</tbody></table></div>
      {orderedRows.filter(r=>r.needsReview||!r.worked).map(r=><div key={'review-'+r.date} className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-3"><b className="text-sm text-amber-200">{r.date} needs a clearer picture</b><p className="text-xs text-slate-400">{r.note||'The actual worked time could not be read confidently.'}</p></div>)}{captureFinished&&orderedRows.some(r=>r.needsReview||!r.worked)&&<button type="button" onClick={()=>{setCaptureFinished(false);setTotalPhotoDone(false);}} className="btn-secondary w-full">Retake unclear pictures</button>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">5. Manual late arrivals</h2><p className="text-sm text-slate-400">CCMS does not show the late duration on this page. Enter it separately for the dates that were late; leave the rest at 00:00.</p>
      {orderedRows.map(r=><label key={'late-'+r.date} className="flex items-center justify-between gap-3 text-sm"><span>{r.date}</span><input aria-label={'Late duration '+r.date} className="input-field w-28 text-right tabular-nums" placeholder="00:00" value={lateValues[r.date]||''} onChange={e=>setLate(r.date,e.target.value)}/></label>)}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">6. Reconciliation & submission</h2><div className="flex justify-between text-sm"><span className="text-slate-400">Sum of extracted daily totals</span><b className="tabular-nums">{fromMinutes(extractedMinutes)}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">CCMS selected-period grand total</span><b className="tabular-nums">{grandTotal||'Not captured'}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">Difference</span><b className={diff===0?'text-emerald-300':'text-amber-300'}>{diff===null?'—':(diff>0?'+':'')+fromMinutes(diff)}</b></div>
      {error&&<p role="alert" className="rounded-lg bg-red-950/40 p-3 text-sm text-red-300">{error}</p>}{diff!==null&&diff!==0&&<div className="rounded-lg border border-amber-700/50 bg-amber-950/30 p-3"><b className="text-sm text-amber-200">The totals do not match.</b><p className="mt-1 text-xs text-slate-300">Do not submit. Review the flagged dates above. If no individual row is flagged, recapture the relevant table pictures and the final total picture so the reading can be checked again.</p><button type="button" onClick={()=>{setCaptureFinished(false);setTotalPhotoDone(false);}} className="mt-2 btn-secondary w-full">Recheck CCMS pictures</button></div>}{message&&<p role="status" className="text-sm text-emerald-300">{message}</p>}
      {!ready&&<p className="text-xs text-amber-300">Submission is locked until every date is captured, uncertain rows are resolved, and the final CCMS grand total exactly matches.</p>}
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={lateReviewed} onChange={e=>setLateReviewed(e.target.checked)} className="mt-0.5"/> I checked every date and entered all late arrivals manually; dates without lateness are 00:00.</label><label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={reviewOpen} onChange={e=>setReviewOpen(e.target.checked)} className="mt-0.5"/> I reviewed the simplified daily results and approve saving this pointage.</label>
      <button type="button" disabled={!ready||!reviewOpen||busy||approved} onClick={()=>void submit()} className="btn-primary w-full disabled:opacity-40">{busy?'Saving…':approved?'Submitted and saved':'Confirm & submit pointage'}</button>
      {approved&&<p className="text-sm text-emerald-300">The verified records are saved online and available to the payroll simulator.</p>}
    </section>
  </main>;
}
