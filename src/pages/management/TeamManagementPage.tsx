import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { requireSupabase } from '../../lib/supabase';
import { PersonAvatar } from '../../components/PersonAvatar';
import { friendlyErrorMessage } from '../../utils/errors';

type TeamMember = { user_id:string; member_role:'member'|'manager'; profile?:{id:string;first_name:string;last_name:string;avatar_url:string|null}|{id:string;first_name:string;last_name:string;avatar_url:string|null}[]|null };
type Team = { id:string; name:string; description:string|null; team_members:TeamMember[] };
type Employee = { id:string; first_name:string; last_name:string; avatar_url:string|null };

export function TeamManagementPage() {
  const { user, isManagement } = useAuth();
  const [teams,setTeams] = useState<Team[]>([]);
  const [canManageTeams,setCanManageTeams] = useState(isManagement);
  const [canViewTeams,setCanViewTeams] = useState(isManagement);
  const [employees,setEmployees] = useState<Employee[]>([]);
  const [name,setName] = useState('');
  const [description,setDescription] = useState('');
  const [memberChoice,setMemberChoice] = useState<Record<string,string>>({});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<string|null>(null);
  const [message,setMessage] = useState<string|null>(null);

  const load = async (manage = (isManagement || canManageTeams)) => {
    const sb=requireSupabase();
    const teamPromise=sb.from('teams').select('id,name,description,team_members(user_id,member_role,profile:profiles!team_members_user_id_fkey(id,first_name,last_name,avatar_url))').order('name');
    const employeePromise=manage ? sb.from('profiles').select('id,first_name,last_name,avatar_url').eq('status','approved').order('first_name') : Promise.resolve({data:[],error:null});
    const [{data:teamData,error:teamError},{data:employeeData,error:employeeError}]=await Promise.all([teamPromise,employeePromise]);
    if(teamError)throw teamError;if(employeeError)throw employeeError;
    setTeams((teamData||[]) as Team[]);setEmployees((employeeData||[]) as Employee[]);
  };
  useEffect(()=>{
    if(!user)return;
    let active=true;
    const initialize=async()=>{
      let allowed=isManagement;
      if(!allowed){
        const {data,error:err}=await requireSupabase().from('team_members').select('team_id').eq('user_id',user.id).eq('member_role','manager').limit(1);
        if(err)throw err;
        allowed=Boolean(data?.length);
      }
      const {data:memberships,error:membershipError}=isManagement ? {data:[],error:null} : await requireSupabase().from('team_members').select('team_id,member_role').eq('user_id',user.id);
      if(membershipError)throw membershipError;
      const canView=isManagement||Boolean(memberships?.length);
      if(active){setCanManageTeams(allowed||Boolean(memberships?.some((m:any)=>m.member_role==='manager')));setCanViewTeams(canView);}
      if(canView)await load(allowed||Boolean(memberships?.some((m:any)=>m.member_role==='manager')));
    };
    void initialize().catch(e=>active&&setError(friendlyErrorMessage(e)));
    return()=>{active=false;};
  },[user?.id,isManagement]);

  const createTeam=async(e:FormEvent)=>{
    e.preventDefault();if(!user)return;setBusy(true);setError(null);setMessage(null);
    try{const {error:err}=await requireSupabase().from('teams').insert({name:name.trim(),description:description.trim()||null,created_by:user.id});if(err)throw err;setName('');setDescription('');setMessage('Team created.');await load();}
    catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(false);}
  };
  const addMember=async(teamId:string)=>{
    const selected=memberChoice[teamId];if(!selected||!user)return;setBusy(true);setError(null);setMessage(null);
    try{const {error:err}=await requireSupabase().from('team_members').insert({team_id:teamId,user_id:selected,member_role:'member',added_by:user.id});if(err)throw err;setMemberChoice(v=>({...v,[teamId]:''}));setMessage('Employee added to team.');await load();}
    catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(false);}
  };
  const setRole=async(teamId:string,userId:string,member_role:'member'|'manager')=>{
    setBusy(true);setError(null);try{const {error:err}=await requireSupabase().from('team_members').update({member_role}).eq('team_id',teamId).eq('user_id',userId);if(err)throw err;await load();}
    catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(false);}
  };
  const removeMember=async(teamId:string,userId:string)=>{
    if(!window.confirm('Remove this employee from the team?'))return;setBusy(true);setError(null);
    try{const {error:err}=await requireSupabase().from('team_members').delete().eq('team_id',teamId).eq('user_id',userId);if(err)throw err;setMessage('Employee removed from team.');await load();}
    catch(e){setError(friendlyErrorMessage(e));}finally{setBusy(false);}
  };

  if(!canViewTeams)return <div className="card p-5 text-sm text-slate-500">You are not assigned to a team yet.</div>;
  return <div className="space-y-5">
    <div><h1 className="text-2xl font-bold">{canManageTeams ? 'Team Management' : 'My Team'}</h1><p className="text-sm text-slate-600 dark:text-slate-400">{canManageTeams ? 'Manage team membership and appoint team managers.' : 'View your team members and their roles.'}</p></div>
    {error&&<div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
    {message&&<div role="status" className="text-sm text-emerald-600">{message}</div>}
    {isManagement && <form onSubmit={createTeam} className="card p-5 space-y-3">
      <h2 className="font-bold">Create a team</h2>
      <input className="input-field" value={name} onChange={e=>setName(e.target.value)} minLength={2} maxLength={80} required placeholder="Team name" />
      <textarea className="input-field min-h-20" value={description} onChange={e=>setDescription(e.target.value)} maxLength={500} placeholder="Description (optional)" />
      <button className="btn-primary" disabled={busy||name.trim().length<2}>{busy?'Saving…':'Create team'}</button>
    </form>}
    <section className="space-y-3"><h2 className="font-bold">Teams ({teams.length})</h2>
      {teams.length===0?<div className="card p-5 text-sm text-slate-500">No teams have been created yet.</div>:teams.map(team=>{
        const memberIds=new Set(team.team_members.map(m=>m.user_id));
        const available=employees.filter(e=>!memberIds.has(e.id));
        return <article key={team.id} className="card p-5 space-y-4">
          <div><h3 className="font-bold text-lg">{team.name}</h3>{team.description&&<p className="text-sm text-slate-500">{team.description}</p>}<p className="text-xs text-slate-500 mt-1">{team.team_members.length} member(s)</p></div>
          <div className="space-y-2">{team.team_members.map(member=>{
            const person=Array.isArray(member.profile)?member.profile[0]:member.profile;
            return <div key={member.user_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-2">
              <div className="flex items-center gap-2 min-w-0">{person&&<PersonAvatar name={person.first_name+' '+person.last_name} avatarUrl={person.avatar_url}/>}<span className="text-sm font-medium truncate">{person?person.first_name+' '+person.last_name:'Employee'}</span></div>
              {canManageTeams && <div className="flex items-center gap-2"><select aria-label="Team role" className="input-field w-auto py-1.5 text-xs" value={member.member_role} onChange={e=>void setRole(team.id,member.user_id,e.target.value as 'member'|'manager')} disabled={busy}><option value="member">Member</option><option value="manager">Team manager</option></select><button type="button" className="text-xs font-semibold text-red-600" disabled={busy} onClick={()=>void removeMember(team.id,member.user_id)}>Remove</button></div>}
            </div>;
          })}</div>
          {canManageTeams && <div className="flex gap-2 border-t border-slate-200 dark:border-slate-800 pt-3"><select className="input-field flex-1 py-2" aria-label={'Add member to '+team.name} value={memberChoice[team.id]||''} onChange={e=>setMemberChoice(v=>({...v,[team.id]:e.target.value}))}><option value="">Choose an approved employee…</option>{available.map(e=><option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}</select><button type="button" className="btn-primary text-xs" disabled={busy||!memberChoice[team.id]} onClick={()=>void addMember(team.id)}>Add</button></div>}
        </article>;
      })}
    </section>
  </div>;
}
