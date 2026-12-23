import { useEffect, useMemo, useRef, useState } from 'react';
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
const imageData = async(file:File):Promise<{dataUrl:string;width:number}>=>{
  let bitmap:ImageBitmap;
  try{bitmap=await createImageBitmap(file);}catch{throw new Error('Could not read this photo. Please retake it as a JPG or choose another image.');}
  try{
    const maxSide=3000;
    const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('Could not prepare the photo for analysis.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    let quality=0.9;
    let data=canvas.toDataURL('image/jpeg',quality);
    while(data.length>8_000_000&&quality>0.55){quality-=0.07;data=canvas.toDataURL('image/jpeg',quality);}
    if(data.length>8_000_000)throw new Error('Photo is still too large after compression. Please crop the table area and retake it.');
    return {dataUrl:data,width:canvas.width};
  }finally{bitmap.close();}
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

type OcrToken = { text: string; x: number; y: number; h: number };
type CcmsColumnLayout = { dateX:number; scheduleX:number; hoursX:number|null; exemptX:number|null; totalXs:number[]; workX:number|null; lunchX:number|null; breakX:number|null; adjustmentX:number|null; bulkX:number|null };
const parseCcmsOfflineOcr = async (dataUrl: string, imageWidth:number, start: string, end: string, knownLayout?: CcmsColumnLayout | null, isLastPhoto = false) => {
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
  // Use the actual processed image width, never the rightmost recognised token:
  // OCR may miss the dark-blue final Total column on an individual photo.
  const photoRightEdge=Math.max(imageWidth,1);
  const normalize = (v:string) => v.toLowerCase().replace(/[Oo]/g,'0').replace(/[Il|]/g,'1').replace(/\s*:\s*/g,':').replace(/\s*([/.-])\s*/g,'$1');
  const dateFor = (raw:string) => {
    const clean=normalize(raw);
    const iso=clean.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (iso) {
      const value=iso[1]+'-'+pad(Number(iso[2]))+'-'+pad(Number(iso[3]));
      return value>=start&&value<=end?value:null;
    }
    const dm=clean.match(/\b(\d{1,2})[/.\\-](\d{1,2})(?:[/.\\-](\d{2,4}))?\b/);
    if (!dm) return null;
    const day=pad(Number(dm[1])), month=pad(Number(dm[2]));
    const explicit=dm[3] ? (dm[3].length===2?'20'+dm[3]:dm[3]) : '';
    const candidates=datesBetween(start,end).filter(d=>d.slice(8,10)===day&&d.slice(5,7)===month);
    return explicit ? candidates.find(d=>d.slice(0,4)===explicit)||null : candidates[0]||null;
  };
  const timeValues = (raw:string) => [...normalize(raw).matchAll(/\b((?:[01]?\d|2[0-3]):[0-5]\d|24:00)\b/g)].map(m=>m[1].length===4?'0'+m[1]:m[1]);
  const median=(values:number[])=>{const a=[...values].sort((x,y)=>x-y);return a.length?a[Math.floor(a.length/2)]:12;};
  const rowGroups: { y:number; tokens:OcrToken[]; text:string }[]=[];
  const ordered=[...tokens].sort((a,b)=>a.y-b.y||a.x-b.x);
  for(const token of ordered){
    let group=rowGroups.find(g=>Math.abs(g.y-token.y)<=Math.max(5,Math.min(14,token.h*0.55)));
    if(!group){group={y:token.y,tokens:[],text:''};rowGroups.push(group);}
    group.tokens.push(token);
    group.y=group.tokens.reduce((sum,t)=>sum+t.y,0)/group.tokens.length;
  }
  for(const g of rowGroups)g.text=[...g.tokens].sort((a,b)=>a.x-b.x).map(t=>t.text).join(' ');
  const dateGroups=rowGroups.map(g=>({...g,date:dateFor(g.text)})).filter(g=>g.date&&g.date>=start&&g.date<=end) as (typeof rowGroups[number]&{date:string})[];
  const dates=[...new Set(dateGroups.map(g=>g.date))];
  if(!dates.length&&!isLastPhoto)return {rows:[],scheduled_grand_total:'',worked_grand_total:'',recognizedText:result.text||'',recognizedDates:[] as string[],columnLayout:knownLayout||null};

  // The CCMS headings appear only above the first photographed section.
  // Read them once, then reuse their horizontal column positions for every
  // subsequent overlapping photo in this capture batch.
  let layout: CcmsColumnLayout | null = knownLayout || null;
  if (!layout) {
    const firstDateY=Math.min(...dateGroups.map(g=>g.y));
    const headerBand=Math.max(...tokens.map(t=>t.h))*2.5;
    // OCR can return punctuation, joined words, or slightly offset boxes for
    // table headings. Search the heading area immediately above the first
    // dated row, not only tokens strictly above its baseline.
    const headerTokens=tokens.filter(t=>t.y<=firstDateY+headerBand);
    // Use both individual word boxes and complete ML Kit text lines. The
    // element-level OCR can split or misread a heading even when line.text
    // contains the complete word (e.g. "Schedule Start Stop").
    const headerLabelTokens:OcrToken[]=[...headerTokens];
    for(const block of result.blocks||[]){
      for(const line of block.lines||[]){
        const b=line.boundingBox;
        if(!b||!line.text)continue;
        const y=(b.top+b.bottom)/2;
        if(y<=firstDateY+headerBand)headerLabelTokens.push({text:line.text,x:b.left,y,h:Math.max(1,b.bottom-b.top)});
      }
    }
    // Keep label normalisation separate from time/date OCR normalisation.
    // Correct common OCR substitutions only for heading text.
    const label=(value:string)=>value.toLocaleLowerCase().normalize('NFD')
      .replace(/[\\u0300-\\u036f]/g,'').replace(/0/g,'o').replace(/1/g,'l')
      .replace(/5/g,'s').replace(/[^a-z]/g,'');
    const distance=(a:string,b:string)=>{
      const prev=Array.from({length:b.length+1},(_,i)=>i);
      for(let i=1;i<=a.length;i++){
        let diagonal=prev[0];prev[0]=i;
        for(let j=1;j<=b.length;j++){
          const above=prev[j];
          prev[j]=Math.min(prev[j]+1,prev[j-1]+1,diagonal+(a[i-1]===b[j-1]?0:1));
          diagonal=above;
        }
      }
      return prev[b.length];
    };
    const hasAny=(value:string,aliases:string[])=>{
      const cleaned=label(value);
      if(!cleaned)return false;
      return aliases.some(alias=>cleaned===alias||cleaned.startsWith(alias)||cleaned.includes(alias)||
        (alias.length>=6&&cleaned.length>=alias.length-1&&cleaned.length<=alias.length+2&&distance(cleaned.slice(0,alias.length),alias)<=1));
    };
    const findHeading=(aliases:string[])=>{
      const wordMatches=headerTokens.filter(t=>hasAny(t.text,aliases));
      return wordMatches.length?wordMatches:headerLabelTokens.filter(t=>hasAny(t.text,aliases));
    };
    const dateCandidates=findHeading(['date','jour','fecha']);
    const scheduleCandidates=findHeading(['schedule','horaire','planning','programme','plagehoraire','startstop']);
    if(!dateCandidates.length||!scheduleCandidates.length) throw new Error('The first photo must show the CCMS column headings (Date/Jour and Schedule/Horaire). The heading words were not recognised clearly enough; no values were guessed.');
    const findX=(aliases:string[],from=0)=> {
      const wordMatches=headerTokens.filter(t=>t.x>=from&&hasAny(t.text,aliases));
      const found=wordMatches.length?wordMatches:headerLabelTokens.filter(t=>t.x>=from&&hasAny(t.text,aliases));
      return found.length?Math.min(...found.map(t=>t.x)):null;
    };
    const dateX=Math.min(...dateCandidates.map(t=>t.x));
    const scheduleX=Math.min(...scheduleCandidates.map(t=>t.x));
    if(scheduleX<=dateX) throw new Error('Could not establish the Date and Schedule column positions from the first photo. No values were guessed.');
    const exemptX=findX(['exempt','exempte','exemption','dispense']);
    const totalWordMatches=headerTokens.filter(t=>hasAny(t.text,['total','totaux']));
    const totalXs=(totalWordMatches.length?totalWordMatches:headerLabelTokens.filter(t=>hasAny(t.text,['total','totaux']))).map(t=>t.x).sort((a,b)=>a-b);
    const hoursDetected=findX(['hours','hour','heures','heure']);
    const hoursX=hoursDetected??(exemptX!==null?scheduleX+(exemptX-scheduleX)*0.55:totalXs.length?scheduleX+(totalXs[0]-scheduleX)*0.4:null);
    const workX=findX(['work','travail','worked','effectue','effectuees']);
    const lunchX=findX(['lunch','dejeuner','repas']);
    const breakX=findX(['break','pause']);
    const adjustmentX=findX(['adjustment','ajustement','timeadjustment'])??findX(['time','temps']);
    const bulkX=findX(['bulk','group']);
    // Store horizontal anchors as ratios, not raw pixels: each phone photo
    // can have a slightly different crop/zoom even when it shows the same table.
    layout={
      dateX:dateX/photoRightEdge,scheduleX:scheduleX/photoRightEdge,
      hoursX:hoursX===null?null:hoursX/photoRightEdge,exemptX:exemptX===null?null:exemptX/photoRightEdge,
      totalXs:totalXs.map(x=>x/photoRightEdge),workX:workX===null?null:workX/photoRightEdge,
      lunchX:lunchX===null?null:lunchX/photoRightEdge,breakX:breakX===null?null:breakX/photoRightEdge,
      adjustmentX:adjustmentX===null?null:adjustmentX/photoRightEdge,bulkX:bulkX===null?null:bulkX/photoRightEdge
    };
  }
  // Reproject the shared normalized column layout into this photo's coordinates.
  const pixelLayout:CcmsColumnLayout={
    dateX:layout.dateX*photoRightEdge,scheduleX:layout.scheduleX*photoRightEdge,
    hoursX:layout.hoursX===null?null:layout.hoursX*photoRightEdge,exemptX:layout.exemptX===null?null:layout.exemptX*photoRightEdge,
    totalXs:layout.totalXs.map(x=>x*photoRightEdge),workX:layout.workX===null?null:layout.workX*photoRightEdge,
    lunchX:layout.lunchX===null?null:layout.lunchX*photoRightEdge,breakX:layout.breakX===null?null:layout.breakX*photoRightEdge,
    adjustmentX:layout.adjustmentX===null?null:layout.adjustmentX*photoRightEdge,bulkX:layout.bulkX===null?null:layout.bulkX*photoRightEdge
  };
  const {dateX,scheduleX,hoursX,exemptX,totalXs,workX,lunchX,breakX,adjustmentX,bulkX}=pixelLayout;
  const scheduledTotalX=totalXs.length?totalXs[0]:null;
  const workedTotalX=totalXs.length?totalXs[totalXs.length-1]:null;
  const medianHeight=median(tokens.map(t=>t.h));
  const sortedDateGroups=[...dateGroups].sort((a,b)=>a.y-b.y);
  const boundaries=[dateX,scheduleX,hoursX,exemptX,...totalXs,workX,lunchX,breakX,adjustmentX,bulkX].filter((v):v is number=>v!==null).sort((a,b)=>a-b);
  const rightOf=(x:number|null)=>x===null?null:boundaries.find(v=>v>x)??null;
  const rows:CcmsDay[]=[];
  for(const anchor of sortedDateGroups){
    const prev=sortedDateGroups.filter(g=>g.y<anchor.y).at(-1);
    const next=sortedDateGroups.find(g=>g.y>anchor.y);
    const previousGap=prev?anchor.y-prev.y:Infinity;
    const nextGap=next?next.y-anchor.y:Infinity;
    const rowStep=Math.min(previousGap,nextGap);
    const safeStep=Number.isFinite(rowStep)?rowStep:medianHeight*3;
    // One date row can span multiple OCR baselines (two schedule intervals).
    // Split the table vertically at the midpoints between adjacent date rows.
    const rowTop=prev?(prev.y+anchor.y)/2:anchor.y-safeStep/2;
    const rowBottom=next?(anchor.y+next.y)/2:anchor.y+safeStep/2;
    const rowTokens=tokens.filter(t=>t.y>=rowTop&&t.y<rowBottom);
    const xSorted=[...rowTokens].sort((a,b)=>a.x-b.x);
    const cell=(left:number|null,right:number|null)=> {
      if(left===null)return [] as OcrToken[];
      return xSorted.filter(t=>t.x>=left-(medianHeight*0.2)&&(right===null||t.x<right));
    };
    const scheduleTokens=cell(scheduleX,rightOf(scheduleX));
    const scheduleTimes=timeValues(scheduleTokens.map(t=>t.text).join(' '));
    const hoursTokens=cell(hoursX,rightOf(hoursX));
    const hoursTimes=timeValues(hoursTokens.map(t=>t.text).join(' '));
    // CCMS has two distinct Total columns: the first is scheduled total
    // (after Hours/Exempt); the last, far-right Total is worked total.
    // Time Adjustment → Time is an adjustment field, NOT worked time.
    const scheduledTotalTokens=scheduledTotalX===null?[]:cell(scheduledTotalX,rightOf(scheduledTotalX));
    const scheduledTotalTimes=timeValues(scheduledTotalTokens.map(t=>t.text).join(' '));
    const workedTotalTokens=workedTotalX===null?[]:cell(workedTotalX,rightOf(workedTotalX));
    const workedTotalTimes=timeValues(workedTotalTokens.map(t=>t.text).join(' '));
    const segments:string[]=[];
    if(scheduleTimes.length===2||scheduleTimes.length===4){
      for(let i=0;i<scheduleTimes.length;i+=2)segments.push(scheduleTimes[i]+'–'+scheduleTimes[i+1]);
    }
    // Only populate a value when its labelled column contains exactly one unambiguous time.
    const worked=workedTotalTimes.length===1?workedTotalTimes[0]:null;
    const dailyTotal=worked;
    const scheduledHours=scheduledTotalTimes.length===1?scheduledTotalTimes[0]:(hoursTimes.length===1?hoursTimes[0]:null);
    const scheduleText=scheduleTokens.map(t=>t.text).join(' ');
    const status=/no\s*schedule|holiday|repos|day off|off day|absen|conge|congé/i.test(scheduleText+' '+anchor.text)?(scheduleText+' '+anchor.text).match(/no\s*schedule|holiday|repos|day off|off day|absen|conge|congé/i)?.[0]||null:null;
    rows.push({
      date:anchor.date,scheduleStart:segments[0]?.split('–')[0]||null,scheduleEnd:segments[segments.length-1]?.split('–')[1]||null,
      scheduleSegments:segments,scheduledHours,worked,exemption:null,dailyTotal,status,
      confidence:0,needsReview:!worked||!scheduledHours,
      note:!worked||!scheduledHours?'The date was recognised, but one or more labelled CCMS time columns were not read unambiguously. Check the original CCMS row.':'Read from the labelled CCMS columns on this phone.'
    });
  }
  const lastDateY=dateGroups.length?Math.max(...dateGroups.map(g=>g.y)):-Infinity;
  let scheduled_grand_total='';
  let worked_grand_total='';
  if(isLastPhoto&&scheduledTotalX!==null&&workedTotalX!==null){
    const summaryTokens=tokens.filter(t=>dateGroups.length?t.y>lastDateY+medianHeight*0.8:true);
    const readBottom=(x:number)=>{
      const right=rightOf(x);
      const column=summaryTokens.filter(t=>t.x>=x-medianHeight*0.2&&(right===null||t.x<right));
      if(!column.length)return '';
      const bottomY=Math.max(...column.map(t=>t.y));
      const line=column.filter(t=>Math.abs(t.y-bottomY)<=Math.max(5,medianHeight*0.8));
      const values=timeValues(line.map(t=>t.text).join(' '));
      return values.length===1?values[0]:'';
    };
    scheduled_grand_total=readBottom(scheduledTotalX);
    worked_grand_total=readBottom(workedTotalX);
  }
  return {rows,scheduled_grand_total,worked_grand_total,recognizedText:result.text||'',recognizedDates:dates,columnLayout:layout};
};

const monthDefault = '2026-12';
export function CcmsImportPage() {
  const { user } = useAuth();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [period,setPeriod]=useState(monthDefault);
  const [rows,setRows]=useState<CcmsDay[]>([]);
  const [recognizedDates,setRecognizedDates]=useState<string[]>([]);
  const [photos,setPhotos]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [scheduledGrandTotal,setScheduledGrandTotal]=useState('');
  const [workedGrandTotal,setWorkedGrandTotal]=useState('');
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
  const seen=new Set(recognizedDates);
  const missing=range.dates.filter(d=>!seen.has(d));
  const askMissing=captureFinished&&missing.length>0;
  const extractedMinutes=rows.reduce((sum,r)=>sum+(r.worked?toMinutes(r.worked):0),0);
  const extractedScheduledMinutes=rows.reduce((sum,r)=>sum+(r.scheduledHours?toMinutes(r.scheduledHours):0),0);
  const workedDiff=workedGrandTotal?extractedMinutes-toMinutes(workedGrandTotal):null;
  const scheduledDiff=scheduledGrandTotal?extractedScheduledMinutes-toMinutes(scheduledGrandTotal):null;
  const totalsMatch=workedDiff===0&&scheduledDiff===0;
  const orderedRows=[...rows].sort((a,b)=>a.date.localeCompare(b.date));
  const columnLayoutRef=useRef<CcmsColumnLayout|null>(null);
  const [queuedFiles,setQueuedFiles]=useState<File[]>([]);
  const [savedPhotos,setSavedPhotos]=useState<File[]>([]);
  const [photoCacheReady,setPhotoCacheReady]=useState(false);
  useEffect(()=>{let active=true;restoreCcmsPhotos().then(files=>{if(active){if(files.length){setSavedPhotos(files);setQueuedFiles(files);setPhotos(0);setMessage(files.length+' previously captured CCMS photo(s) restored from this phone. Analyse them again to rebuild the review.');}setPhotoCacheReady(true);}}).catch(e=>{if(active)setError(e instanceof Error?e.message:String(e));});return()=>{active=false;};},[]);
  useEffect(()=>{if(!photoCacheReady)return;const task=savedPhotos.length?persistCcmsPhotos(savedPhotos):clearCcmsPhotos();void task.catch(e=>setError(e instanceof Error?e.message:'Could not update the local CCMS photo cache.'));},[savedPhotos,photoCacheReady]);
  const [analysisProgress,setAnalysisProgress]=useState(0);
  const [analysisTotal,setAnalysisTotal]=useState(0);
  const [analysisErrors,setAnalysisErrors]=useState<string[]>([]);
  const queuePhoto=(file:File)=>{setQueuedFiles(v=>[...v,file]);setSavedPhotos(current=>[...current,file]);setCaptureFinished(false);setError('');setMessage('');};
  const analyseOne=async(file:File,isLastPhoto=false)=>{
    if(!Capacitor.isNativePlatform())throw new Error('Free on-device CCMS reading is available in the installed Android app. No paid AI request was made.');
    const prepared=await imageData(file);
    const result=await parseCcmsOfflineOcr(prepared.dataUrl,prepared.width,range.start,range.end,columnLayoutRef.current,isLastPhoto);
    if(result.columnLayout)columnLayoutRef.current=result.columnLayout;
    const incoming=result.rows as CcmsDay[];
    if(incoming.length)setRows(current=>{const map=new Map(current.map(r=>[r.date,r]));incoming.forEach(r=>{if(r.date>=range.start&&r.date<=range.end){const prior=map.get(r.date);map.set(r.date,prior?{...prior,...r,worked:r.worked||prior.worked,dailyTotal:r.dailyTotal||prior.dailyTotal,scheduledHours:r.scheduledHours||prior.scheduledHours,scheduleSegments:r.scheduleSegments.length?r.scheduleSegments:prior.scheduleSegments,scheduleStart:r.scheduleStart||prior.scheduleStart,scheduleEnd:r.scheduleEnd||prior.scheduleEnd,needsReview:!(r.worked||prior.worked)||!(r.scheduledHours||prior.scheduledHours)}:r);}});return [...map.values()].sort((x,y)=>x.date.localeCompare(y.date));});
    if(result.recognizedDates?.length)setRecognizedDates(current=>[...new Set([...current,...result.recognizedDates])]);
    if(result.scheduled_grand_total)setScheduledGrandTotal(result.scheduled_grand_total);
    if(result.worked_grand_total)setWorkedGrandTotal(result.worked_grand_total);
    if(result.scheduled_grand_total&&result.worked_grand_total)setTotalPhotoDone(true);
    if(!incoming.length&&!result.scheduled_grand_total&&!result.worked_grand_total)throw new Error('The free on-device reader could not find a date row or both bottom totals in this photo. No paid API was used.');
    return incoming.length;
  };
  const analyseAll=async()=>{
    if(!queuedFiles.length||busy)return;
    setBusy(true);setError('');setMessage('');setAnalysisProgress(0);setAnalysisTotal(queuedFiles.length);setAnalysisErrors([]);
    const files=[...queuedFiles];const sourceFiles=[...savedPhotos];let ok=0;let rowCount=0;const failures:string[]=[];const failedFiles:File[]=[];
    for(let i=0;i<files.length;i++){try{rowCount+=await analyseOne(files[i],i===files.length-1);ok++;}catch(e){failures.push('Photo '+(i+1)+': '+(e instanceof Error?e.message:String(e)));failedFiles.push(files[i]);}setAnalysisProgress(i+1);}
    setPhotos(Math.max(0,sourceFiles.length-failedFiles.length));setAnalysisErrors(failures);setQueuedFiles(failedFiles);setCaptureFinished(failedFiles.length===0);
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
    if(missing.length||!totalPhotoDone||!totalsMatch||!lateReviewed||orderedRows.some(r=>r.needsReview||!r.worked||!r.scheduledHours))return;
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
      const next={...payload,period,days,settings:payload.settings||undefined,ccmsImport:{start:range.start,end:range.end,ccmsScheduledGrandTotal:scheduledGrandTotal,ccmsWorkedGrandTotal:workedGrandTotal,extractedScheduledTotal:fromMinutes(extractedScheduledMinutes),extractedWorkedTotal:fromMinutes(extractedMinutes),submittedAt:new Date().toISOString()}};
      const {error:saveError}=await sb.from('pay_simulator_months').upsert({
        user_id:user.id,period_key:period,period_start:period+'-01',
        period_end:new Date(Number(period.slice(0,4)),Number(period.slice(5,7)),0).toISOString().slice(0,10),payload:next,updated_at:new Date().toISOString()
      },{onConflict:'user_id,period_key'});
      if(saveError)throw saveError;
      setApproved(true);setMessage('Verified CCMS pointage saved to your ShiftMatch account.');setQueuedFiles([]);setSavedPhotos([]);setPhotos(0);await clearCcmsPhotos();
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  };
  const setLate=(date:string,value:string)=>setLateValues(v=>({...v,[date]:value}));
  const updateRowValue=(date:string,value:string)=>setRows(current=>current.map(r=>{if(r.date!==date)return r;const next={...r,worked:value||null,dailyTotal:value||null};const reviewed=!!next.worked&&!!next.scheduledHours;return {...next,needsReview:!reviewed,confidence:reviewed?1:r.confidence,note:reviewed?'Manually checked against CCMS.':r.note};}));
  const ready=missing.length===0&&captureFinished&&totalPhotoDone&&totalsMatch&&lateReviewed&&orderedRows.length===range.dates.length&&!orderedRows.some(r=>r.needsReview||!r.worked||!r.scheduledHours);
  return <main className="min-h-screen -m-4 sm:-m-6 bg-slate-950 text-slate-100 p-4 sm:p-6 space-y-5">
    <div><Link to="/pay-simulator" className="text-xs text-amber-300 hover:underline">← Back to Pay Simulator</Link><section className="mt-3 rounded-2xl border-2 border-amber-400 bg-gradient-to-br from-amber-950 via-slate-900 to-slate-900 p-5 sm:p-6 shadow-xl shadow-amber-950/30"><p className="text-xs sm:text-sm font-black uppercase tracking-[.18em] text-amber-300">Important · Automatic pointage and payroll</p><h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-white">Import your working times from CCMS</h1><p className="mt-2 text-sm sm:text-base leading-relaxed text-slate-200">Take photos of your CCMS records. ShiftMatch reads the dates and working times and adds them directly to your daily pointage. Your salary, bonuses and work statistics are then calculated automatically from those imported hours, without entering every day manually.</p><div className="mt-4 rounded-xl border border-amber-300/40 bg-black/25 p-3"><div className="font-bold text-amber-200">Daily pointage · TP payroll cycle</div><div className="mt-1 text-lg font-extrabold text-white">CCMS photos → automatic pointage → payroll calculations</div><p className="mt-1 text-sm text-slate-200">Importing your CCMS records is the essential first step: it fills your daily working times and gives ShiftMatch the data needed to calculate your pay and statistics accurately.</p></div></section></div>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">1. Select the payroll month</h2>
      <label className="block"><span className="label-text">Month being imported</span><input className="input-field max-w-xs" type="month" value={period} onChange={e=>{setPeriod(e.target.value);columnLayoutRef.current=null;setRows([]);setRecognizedDates([]);setPhotos(0);setQueuedFiles([]);setSavedPhotos([]);void clearCcmsPhotos();setAnalysisProgress(0);setAnalysisErrors([]);setScheduledGrandTotal('');setWorkedGrandTotal('');setTotalPhotoDone(false);setCaptureFinished(false);setLateReviewed(false);setApproved(false);setMissingPhoto([]);}}/></label>
      <div className="rounded-xl bg-slate-950 p-3"><div className="text-xs text-slate-400">Select this exact date range in CCMS</div><div className="mt-1 text-xl font-bold tabular-nums">{range.start} → {range.end}</div><p className="text-xs text-slate-500 mt-1">Includes the previous calendar month for LLS and the 23rd–22nd TP payroll cycle.</p></div>
      <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-300"><li>Set Start Date to <b>{range.start}</b> and End Date to <b>{range.end}</b> in CCMS.</li><li>Capture the table from top to bottom, picture by picture, without skipping rows.</li><li>Keep taking pictures until the full table and bottom summary have both appeared. ShiftMatch reads the period grand total from the bottom line in your final photo.</li></ol>
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">2. Capture CCMS table pictures</h2><span className="text-xs text-slate-400">{queuedFiles.length+photos} captured · {photos} analysed</span></div>
      <p className="text-sm text-slate-400">Take all overlapping photos first. Analyse them together when finished.</p>
      <button type="button" disabled={busy} onClick={()=>void takePhoto()} className="w-full rounded-xl border-2 border-amber-400 bg-amber-500 px-5 py-4 text-center text-lg font-extrabold text-slate-950 disabled:opacity-50">📷 Take photo</button>
      <input ref={cameraInputRef} className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)queuePhoto(f);e.currentTarget.value='';}} />
      <label className="block rounded-xl border border-slate-600 bg-slate-950 p-3 text-center cursor-pointer"><span className="font-semibold text-slate-200">Choose from gallery</span><input className="sr-only" type="file" accept="image/*" multiple disabled={busy} onChange={e=>{Array.from(e.currentTarget.files||[]).forEach(queuePhoto);e.currentTarget.value='';}}/></label>
      <div className="grid grid-cols-3 gap-2 text-center"><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{range.dates.length}</b><div className="text-[10px] text-slate-500">Dates expected</div></div><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{seen.size}</b><div className="text-[10px] text-slate-500">Dates read</div></div><div className="rounded-lg bg-slate-950 p-2"><b className="text-xl">{missing.length}</b><div className="text-[10px] text-slate-500">Missing dates</div></div></div>
      {askMissing&&missing.length>0&&<div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3"><b className="text-amber-200 text-sm">Missing {missing.length} date(s)</b><p className="text-xs text-slate-400 mt-1">Please take another picture showing these missing dates only:</p><p className="text-sm mt-2 tabular-nums">{missing.join(' · ')}</p></div>}
      {queuedFiles.length>0&&<p className="rounded-lg bg-slate-950 p-3 text-sm">{queuedFiles.length} photo(s) ready. Nothing is analysed until Done.</p>}{savedPhotos.length>0&&<p className="text-xs text-emerald-300">Original photos are saved privately on this phone until you submit the verified pointage. They can be re-analysed after closing and reopening ShiftMatch.</p>}<button type="button" disabled={busy||queuedFiles.length===0} onClick={()=>void analyseAll()} className="btn-secondary w-full disabled:opacity-40">{busy?'Analysing '+analysisProgress+' / '+analysisTotal+'…':'Done — analyse all ('+queuedFiles.length+')'}</button>{analysisErrors.length>0&&<div className="rounded-lg border border-red-800 bg-red-950/30 p-3 text-xs text-red-200">{analysisErrors.map((x,i)=><p key={i}>{x}</p>)}</div>}{captureFinished&&missing.length===0&&<p className="text-sm text-emerald-300">All dates in the selected range are covered.</p>}{missingPhoto.length>0&&<p className="text-xs text-amber-300">Please capture: {missingPhoto.join(', ')}</p>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">3. Automatic CCMS period totals</h2>
      <p className="text-sm text-slate-400">Free on-device reading. ShiftMatch reads both bottom-line values automatically: the first Total column (scheduled) and the far-right Total column (worked). No manual total entry.</p>
      <div className="grid grid-cols-2 gap-3"><div className="rounded-lg bg-slate-950 p-3"><div className="text-xs text-slate-400">Total scheduled</div><b className="text-lg tabular-nums">{scheduledGrandTotal||'Waiting for final photo'}</b></div><div className="rounded-lg bg-slate-950 p-3"><div className="text-xs text-slate-400">Total worked</div><b className="text-lg tabular-nums">{workedGrandTotal||'Waiting for final photo'}</b></div></div>
      {totalPhotoDone&&<p className="text-sm text-emerald-300">Both period totals were detected from the final photo.</p>}
      
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">4. Review extracted pointage</h2>
      <div className="overflow-x-auto"><table className="w-full text-xs min-w-[620px]"><thead><tr className="text-left text-slate-500 border-b border-slate-700"><th className="py-2">Date</th><th>Schedule</th><th>Scheduled total</th><th>Worked total</th><th>OCR check</th></tr></thead><tbody>{orderedRows.map(r=><tr key={r.date} className="border-b border-slate-800"><td className="py-2 tabular-nums">{r.date}</td><td>{r.scheduleSegments?.join(' / ')||[r.scheduleStart,r.scheduleEnd].filter(Boolean).join('–')||'—'}</td><td>{r.scheduledHours||'—'}</td><td><input aria-label={"Worked total "+r.date} className="input-field w-20 text-xs" placeholder="HH:MM" value={r.worked||""} onChange={e=>updateRowValue(r.date,e.target.value)}/></td><td className={r.needsReview?'text-amber-300':'text-emerald-300'}>{r.needsReview?'Check needed':'Column-mapped'}</td></tr>)}</tbody></table></div>
      {orderedRows.filter(r=>r.needsReview||!r.worked||!r.scheduledHours).map(r=><div key={'review-'+r.date} className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-3"><b className="text-sm text-amber-200">{r.date} needs a clearer picture</b><p className="text-xs text-slate-400">{r.note||'The actual worked time could not be read confidently.'}</p></div>)}{captureFinished&&orderedRows.some(r=>r.needsReview||!r.worked)&&<button type="button" onClick={()=>{setQueuedFiles(savedPhotos);setCaptureFinished(false);setTotalPhotoDone(false);}} className="btn-secondary w-full">Re-analyse saved CCMS photos</button>}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">5. Manual late arrivals</h2><p className="text-sm text-slate-400">CCMS does not show the late duration on this page. Enter it separately for the dates that were late; leave the rest at 00:00.</p>
      {orderedRows.map(r=><label key={'late-'+r.date} className="flex items-center justify-between gap-3 text-sm"><span>{r.date}</span><input aria-label={'Late duration '+r.date} className="input-field w-28 text-right tabular-nums" placeholder="00:00" value={lateValues[r.date]||''} onChange={e=>setLate(r.date,e.target.value)}/></label>)}
    </section>
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
      <h2 className="font-bold">6. Reconciliation & submission</h2><div className="flex justify-between text-sm"><span className="text-slate-400">Daily scheduled total sum</span><b className="tabular-nums">{fromMinutes(extractedScheduledMinutes)}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">CCMS scheduled period total</span><b className="tabular-nums">{scheduledGrandTotal||'Not captured'}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">Scheduled difference</span><b className={scheduledDiff===0?'text-emerald-300':'text-amber-300'}>{scheduledDiff===null?'—':(scheduledDiff>0?'+':'')+fromMinutes(scheduledDiff)}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">Daily worked total sum</span><b className="tabular-nums">{fromMinutes(extractedMinutes)}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">CCMS worked period total</span><b className="tabular-nums">{workedGrandTotal||'Not captured'}</b></div><div className="flex justify-between text-sm"><span className="text-slate-400">Worked difference</span><b className={workedDiff===0?'text-emerald-300':'text-amber-300'}>{workedDiff===null?'—':(workedDiff>0?'+':'')+fromMinutes(workedDiff)}</b></div>
      {error&&<p role="alert" className="rounded-lg bg-red-950/40 p-3 text-sm text-red-300">{error}</p>}{((scheduledDiff!==null&&scheduledDiff!==0)||(workedDiff!==null&&workedDiff!==0))&&<div className="rounded-lg border border-amber-700/50 bg-amber-950/30 p-3"><b className="text-sm text-amber-200">The totals do not match.</b><p className="mt-1 text-xs text-slate-300">Do not submit. Review the flagged dates above. If no individual row is flagged, recapture the relevant table pictures and the final total picture so the reading can be checked again.</p><button type="button" onClick={()=>{setCaptureFinished(false);setTotalPhotoDone(false);}} className="mt-2 btn-secondary w-full">Recheck CCMS pictures</button></div>}{message&&<p role="status" className="text-sm text-emerald-300">{message}</p>}
      {!ready&&<p className="text-xs text-amber-300">Submission is locked until every date is recognised, scheduled and worked totals are reconciled against both CCMS bottom-line totals, and late arrivals are reviewed.</p>}
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={lateReviewed} onChange={e=>setLateReviewed(e.target.checked)} className="mt-0.5"/> I checked every date and entered all late arrivals manually; dates without lateness are 00:00.</label><label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={reviewOpen} onChange={e=>setReviewOpen(e.target.checked)} className="mt-0.5"/> I reviewed the simplified daily results and approve saving this pointage.</label>
      <button type="button" disabled={!ready||!reviewOpen||busy||approved} onClick={()=>void submit()} className="btn-primary w-full disabled:opacity-40">{busy?'Saving…':approved?'Submitted and saved':'Confirm & submit pointage'}</button>
      {approved&&<p className="text-sm text-emerald-300">The verified records are saved online and available to the payroll simulator.</p>}
    </section>
  </main>;
}
