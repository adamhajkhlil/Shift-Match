import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import { getOrCreatePrivateConversation } from '../services/messageService';
import { PersonAvatar } from '../components/PersonAvatar';
import { friendlyErrorMessage } from '../utils/errors';

type Person = { id:string; first_name:string; last_name:string; avatar_url:string|null; availability_note?:string|null };
export function FavoritesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [people,setPeople] = useState<Person[]>([]);
  const [results,setResults] = useState<Person[]>([]);
  const [query,setQuery] = useState('');
  const [busy,setBusy] = useState<string|null>(null);
  const [error,setError] = useState<string|null>(null);
  const load = async () => {
    if (!user) return;
    const {data,error:err} = await requireSupabase().from('user_favorites')
      .select('favorite_user_id, profile:profiles!user_favorites_favorite_user_id_fkey(id,first_name,last_name,avatar_url,availability_note)')
      .eq('user_id',user.id).order('created_at',{ascending:false});
    if (err) throw err;
    setPeople((data||[]).map((row:any)=>row.profile).filter(Boolean) as Person[]);
  };
  useEffect(()=>{let active=true;if(user)void load().catch(e=>active&&setError(friendlyErrorMessage(e)));return()=>{active=false;};},[user?.id]);
  const search = async (value:string) => {
    setQuery(value); setError(null);
    if(value.trim().length<2){setResults([]);return;}
    const {data,error:err}=await requireSupabase().from('profiles').select('id,first_name,last_name,avatar_url,availability_note')
      .eq('status','approved').neq('id',user?.id||'').or('first_name.ilike.%'+value.trim()+'%,last_name.ilike.%'+value.trim()+'%')
      .order('first_name').limit(20);
    if(err){setError(friendlyErrorMessage(err));return;}
    const existing=new Set(people.map(p=>p.id));
    setResults(((data||[]) as Person[]).filter(p=>!existing.has(p.id)));
  };
  const add = async (person:Person) => {
    if(!user)return;setBusy(person.id);setError(null);
    try{const {error:err}=await requireSupabase().from('user_favorites').insert({user_id:user.id,favorite_user_id:person.id});if(err)throw err;await load();setResults(r=>r.filter(x=>x.id!==person.id));}
    catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(null);}
  };
  const remove = async (id:string) => {
    if(!user)return;setBusy(id);setError(null);
    try{const {error:err}=await requireSupabase().from('user_favorites').delete().eq('user_id',user.id).eq('favorite_user_id',id);if(err)throw err;setPeople(p=>p.filter(x=>x.id!==id));}
    catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(null);}
  };
  const message = async (id:string) => {setBusy(id);try{const cid=await getOrCreatePrivateConversation(id);navigate('/messages/'+cid);}catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(null);}};
  return <div className="space-y-5">
    <div><h1 className="text-2xl font-bold">Favorite Colleagues</h1><p className="text-sm text-slate-600 dark:text-slate-400">Keep the colleagues you contact most often close at hand.</p></div>
    {error&&<div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
    <section className="card p-4 space-y-3"><h2 className="font-bold">Add a colleague</h2><input className="input-field" value={query} onChange={e=>void search(e.target.value)} placeholder="Search approved colleagues…" />
      {results.map(p=><div key={p.id} className="flex items-center justify-between gap-3 py-1"><div className="flex items-center gap-2 min-w-0"><PersonAvatar name={p.first_name+' '+p.last_name} avatarUrl={p.avatar_url}/><span className="text-sm font-medium truncate">{p.first_name} {p.last_name}</span></div><button type="button" disabled={busy===p.id} onClick={()=>void add(p)} className="btn-secondary text-xs">Add</button></div>)}
    </section>
    <section className="space-y-3"><h2 className="font-bold">Saved colleagues ({people.length})</h2>
      {people.length===0?<div className="card p-5 text-sm text-slate-500">No favorites yet. Search for a colleague above and add them.</div>:people.map(p=><article key={p.id} className="card p-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3 min-w-0"><PersonAvatar name={p.first_name+' '+p.last_name} avatarUrl={p.avatar_url} size="lg"/><div className="min-w-0"><div className="font-semibold">{p.first_name} {p.last_name}</div>{p.availability_note&&<div className="text-xs text-slate-500 truncate">{p.availability_note}</div>}</div></div><div className="flex gap-2"><button type="button" disabled={busy===p.id} onClick={()=>void message(p.id)} className="btn-primary text-xs">Message</button><button type="button" disabled={busy===p.id} onClick={()=>void remove(p.id)} className="btn-secondary text-xs">Remove</button></div></article>)}
    </section>
  </div>;
}
