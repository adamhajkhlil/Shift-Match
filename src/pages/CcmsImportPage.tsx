import { useMemo, useState } from 'react';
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
const imageData = (file:File) => new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=reject;r.readAsDataURL(file);});
const monthDefault = '2026-12';
export function CcmsImportPage() {
  const { user } = useAuth();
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
  const invoke=async(file:File,action:'analyze_page'|'read_grand_total')=>{
    setBusy(true);setError('');setMessage('');
    try{
      const data=await imageData(file);
      const {data:result,error:fnError}=await requireSupabase().functions.invoke('ccms-photo-import',{body:{action,image:data,period_start:range.start,period_end:range.end}});
      if(fnError)throw fnError;
      if(result?.error)throw new Error(result.error);
      if(action==='analyze_page'){
        const incoming=(result.rows||[]) as CcmsDay[];
        setRows(current=>{
          const map=new Map(current.map(r=>[r.date,r]));
          incoming.forEach(r=>{if(r.date>=range.start&&r.date<=range.end)map.set(r.date,r);});
          return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
        });
        setPhotos(n=>n+1);
        setMessage((incoming.length||0)+' date row(s) read from this picture.');
      }else{
        setGrandTotal(String(result.grand_total||''));
        setTotalPhotoDone(true);
        setMessage('Final CCMS period total read. Ready to reconcile.');
      }
    }catch(e){
      const text=e instanceof Error?e.message:String(e);
      setError(text.includes('OPENAI_API_KEY')?'AI reading is not configured yet. The server needs its private OpenAI API key before photos can be analysed.':text);
    }finally{setBusy(false);}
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
  const ready=missing.length===0&&captureFinished&&totalPhotoDone&&diff===0&&lateReviewed&&orderedRows.length===range.dates.length&&!orderedRows.some(r=>r.needsReview||!r.worked);
  return <main className="min-h-screen -m-4 sm:-m-6 bg-slate-950 text-slate-100 p-4 sm:p-6 space-y-5">
    <div><Link to="/pay-simulator" className="text-xs text-amber-300 hover:underline">← Back to Pay Simulator</Link><p className="mt-3 text-xs uppercase tracking-[.2em] text-amber-400">ShiftMatch · CCMS Smart Import</p><h1 className="text-2xl sm:text-3xl font-bold">Import CCMS pointage</h1><p className="text-sm text-slate-400 mt-1">Photograph every row in order. AI reads the pictures, finds missing dates and checks the final CCMS period total before saving.</p></div>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">1. Select the payroll month</h2>
      <label className="block"><span className="label-text">Month being imported</span><input className="input-field max-w-xs" type="month" value={period} onChange={e=>{setPeriod(e.target.value);setRows([]);setPhotos(0);setGrandTotal('');setTotalPhotoDone(false);setCaptureFinished(false);setLateReviewed(false);setApproved(false);setMissingPhoto([]);}}/></label>
      <div className="rounded-xl bg-slate-950 p-3"><div className="text-xs text-slate-400">Select this exact date range in CCMS</div><div className="mt-1 text-xl font-bold tabular-nums">{range.start} → {range.end}</div><p className="text-xs text-slate-500 mt-1">Includes the previous calendar month for LLS and the 23rd–22nd TP payroll cycle.</p></div>
      <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-300"><li>Set Start Date to <b>{range.start}</b> and End Date to <b>{range.end}</b> in CCMS.</li><li>Capture the table from top to bottom, picture by picture, without skipping rows.</li><li>After all rows, take one final picture showing the selected period's grand total at the bottom.</li></ol>
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">2. Capture CCMS table pictures</h2><span className="text-xs text-slate-400">{photos} analysed</span></div>
      <p className="text-sm text-slate-400">Take one picture at a time. Scroll down slightly between pictures so each section overlaps the previous one and no dates are skipped.</p>
      <label className="block rounded-xl border border-dashed border-amber-500/60 bg-amber-950/20 p-5 text-center cursor-pointer"><span className="block font-semibold text-amber-200">{busy?'Analysing…':'Take next picture'}</span><span className="block text-xs text-slate-400 mt-1">Opens camera on supported phones, or lets you choose a screenshot</span><input className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy||totalPhotoDone||captureFinished} onChange={e=>{const f=e.target.files?.[0];if(f)void invoke(f,'analyze_page');e.currentTarget.value='';}}/></label>
      <div className="grid grid-cols-3 gap-2 text-center"><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{range.dates.length}</b><div className="text-[10px] text-slate-500">Dates expected</div></div><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{seen.size}</b><div className="text-[10px] text-slate-500">Dates read</div></div><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{missing.length}</b><div className="text-[10px] text-slate-500">Missing dates</div></div></div>
      {askMissing&&missing.length>0&&<div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3"><b className="text-amber-200 text-sm">Missing {missing.length} date(s)</b><p className="text-xs text-slate-400 mt-1">Please take another picture showing these missing dates only:</p><p className="text-sm mt-2 tabular-nums">{missing.join(' · ')}</p></div>}
      {!captureFinished&&<button type="button" onClick={()=>setCaptureFinished(true)} className="btn-secondary w-full">I've finished capturing all pictures</button>}{captureFinished&&missing.length>0&&<button type="button" onClick={()=>setCaptureFinished(false)} className="btn-secondary w-full">Continue capturing missing dates</button>}{captureFinished&&missing.length===0&&<p className="text-sm text-emerald-300">All dates in the selected range are covered.</p>}{missingPhoto.length>0&&<p className="text-xs text-amber-300">Please capture: {missingPhoto.join(', ')}</p>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">3. Final picture – CCMS grand total</h2><p className="text-sm text-slate-400">Only after all table rows have been captured, take the last picture showing the grand total for the selected period.</p>
      <label className={'block rounded-xl border border-dashed p-4 text-center cursor-pointer '+(missing.length?'border-slate-700 opacity-50':'border-sky-500/60 bg-sky-950/20')}><span className="font-semibold text-sky-200">{totalPhotoDone?'Grand total captured':'Take final total picture'}</span><input className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy||!captureFinished||missing.length>0} onChange={e=>{const f=e.target.files?.[0];if(f)void invoke(f,'read_grand_total');e.currentTarget.value='';}}/></label>
      {grandTotal&&<div className="rounded-lg bg-slate-950 p-3 flex justify-between"><span className="text-sm text-slate-400">CCMS grand total</span><b className="tabular-nums">{grandTotal}</b></div>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">4. Review extracted pointage</h2>
      <div className="overflow-x-auto"><table className="w-full text-xs min-w-[620px]"><thead><tr className="text-left text-slate-500 border-b border-slate-700"><th className="py-2">Date</th><th>Schedule</th><th>Scheduled</th><th>Worked</th><th>Daily total</th><th>AI check</th></tr></thead><tbody>{orderedRows.map(r=><tr key={r.date} className="border-b border-slate-800"><td className="py-2 tabular-nums">{r.date}</td><td>{r.scheduleSegments?.join(' / ')||[r.scheduleStart,r.scheduleEnd].filter(Boolean).join('–')||'—'}</td><td>{r.scheduledHours||'—'}</td><td className="font-semibold">{r.worked||'—'}</td><td>{r.dailyTotal||'—'}</td><td className={r.needsReview?'text-amber-300':'text-emerald-300'}>{r.needsReview?'Check needed':Math.round(r.confidence*100)+'%'}</td></tr>)}</tbody></table></div>
      {orderedRows.filter(r=>r.needsReview||!r.worked).map(r=><div key={'review-'+r.date} className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-3"><b className="text-sm text-amber-200">{r.date} needs a clearer picture</b><p className="text-xs text-slate-400">{r.note||'The actual worked time could not be read confidently.'}</p></div>)}{captureFinished&&orderedRows.some(r=>r.needsReview||!r.worked)&&<button type="button" onClick={()=>{setCaptureFinished(false);setTotalPhotoDone(false);}} className="btn-secondary w-full">Capture clearer pictures for flagged dates</button>}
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
