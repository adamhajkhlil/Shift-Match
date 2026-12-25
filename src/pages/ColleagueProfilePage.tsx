import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { requireSupabase } from '../lib/supabase';
import { getOrCreatePrivateConversation } from '../services/messageService';
import { RoleBadge } from '../components/StatusBadge';
import { PersonAvatar } from '../components/PersonAvatar';
import type { AppRole } from '../types/database';
import { friendlyErrorMessage } from '../utils/errors';
import { formatTimeHHMM } from '../utils/schedule';
import { EmployeeFeedPage } from './EmployeeFeedPage';

type Colleague = { id:string; first_name:string; last_name:string; avatar_url:string|null; phone:string|null; show_phone_to_colleagues:boolean; availability_note:string|null; status:string };
export function ColleagueProfilePage() {
  const { userId } = useParams<{userId:string}>();
  const navigate = useNavigate();
  const [person,setPerson] = useState<Colleague|null>(null);
  const [role,setRole] = useState<AppRole>('employee');
  const [permanentPrefs,setPermanentPrefs] = useState<{pref1_start_time:string;pref1_end_time:string;pref2_start_time:string|null;pref2_end_time:string|null;pref3_start_time:string|null;pref3_end_time:string|null}|null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState<string|null>(null);
  useEffect(() => { let live=true; void (async()=>{ try {
    const sb=requireSupabase();
    const [p,r,prefs]=await Promise.all([
      sb.from('profiles').select('id,first_name,last_name,avatar_url,phone,show_phone_to_colleagues,availability_note,status').eq('id',userId!).eq('status','approved').maybeSingle(),
      sb.from('user_roles').select('role').eq('user_id',userId!).maybeSingle(),
      sb.from('permanent_schedule_preferences').select('pref1_start_time,pref1_end_time,pref2_start_time,pref2_end_time,pref3_start_time,pref3_end_time').eq('user_id',userId!).maybeSingle()
    ]);
    if(p.error) throw p.error; if(!p.data) throw new Error('This colleague profile is unavailable.');
    if(live){setPerson(p.data as Colleague);setRole((r.data?.role||'employee') as AppRole);setPermanentPrefs(prefs.data as any);}
  } catch(e){if(live)setError(friendlyErrorMessage(e));} finally{if(live)setLoading(false);} })(); return()=>{live=false;}; },[userId]);
  const openChat=async(kind?:'audio'|'video')=>{try{if(!userId)return;const id=await getOrCreatePrivateConversation(userId);navigate('/messages/'+id+(kind?'?call='+kind:''));}catch(e){setError(friendlyErrorMessage(e));}};
  if(loading)return <p className="text-sm text-slate-500">Loading colleague profile…</p>;
  if(error||!person)return <div className="card p-5 space-y-3"><p className="text-sm text-red-600">{error||'Profile unavailable.'}</p><Link className="btn-secondary inline-flex" to="/directory">Back to directory</Link></div>;
  const fullName=person.first_name+' '+person.last_name;
  return <div className="max-w-2xl mx-auto space-y-4">
    <Link to="/directory" className="text-sm text-brand-600 hover:underline">← Employee directory</Link>
    <section className="card overflow-hidden">
      <div className="h-24 bg-gradient-to-r from-brand-700 to-indigo-600"/>
      <div className="px-5 pb-5 -mt-12">
        <PersonAvatar name={fullName} avatarUrl={person.avatar_url} size="xl" className="border-4 border-white dark:border-slate-900 text-slate-700 dark:text-slate-100" />
        <div className="mt-3 flex items-center justify-between gap-2 flex-wrap"><div><h1 className="text-2xl font-bold">{fullName}</h1><div className="mt-1"><RoleBadge role={role}/></div></div><span className="text-xs text-emerald-600 font-semibold">Approved colleague</span></div>
        {permanentPrefs&&<div className="mt-4 rounded-xl border border-brand-200 dark:border-brand-900 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-brand-600 mb-2">Permanent preferred shift times</p><div className="flex flex-wrap gap-2">{[1,2,3].map(n=>{const start=permanentPrefs[`pref${n}_start_time` as keyof typeof permanentPrefs] as string|null;const end=permanentPrefs[`pref${n}_end_time` as keyof typeof permanentPrefs] as string|null;return start&&end?<span key={n} className="rounded-lg bg-brand-50 dark:bg-brand-950/40 px-3 py-2 text-sm font-semibold">{formatTimeHHMM(start)}–{formatTimeHHMM(end)}</span>:null;})}</div></div>}{person.availability_note&&<div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-800 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">About / availability</p><p className="text-sm">{person.availability_note}</p></div>}
        <div className="mt-4 space-y-2 text-sm">
          <div className="flex items-center justify-between gap-3"><span className="text-slate-500">Phone</span>{person.show_phone_to_colleagues&&person.phone?<a className="font-semibold text-brand-600" href={'tel:'+person.phone}>{person.phone}</a>:<span className="text-slate-400">Not shared</span>}</div>
          <p className="text-xs text-slate-500">Only information this colleague has chosen to share is displayed.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-5">
          <button className="btn-primary" onClick={()=>void openChat()}>Message</button>
          <button className="btn-secondary" onClick={()=>void openChat('audio')}>Audio call</button>
          <button className="btn-secondary" onClick={()=>void openChat('video')}>Video call</button>
        </div>
      </div>
    </section>
    <section className="space-y-3"><h2 className="text-xl font-bold">Posts</h2><EmployeeFeedPage profileUserId={person.id} /></section>
  </div>;
}
