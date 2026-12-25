import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import {
  fetchAllEmployeesWithRoles,
  setSupervisorRole,
  updateEmployeeAccountStatus,
  deleteEmployeeAccount,
} from '../../services/managementService';
import { getOrCreatePrivateConversation } from '../../services/messageService';
import type { Profile, RolePermissions, UserRoleRecord } from '../../types/database';
import { AccountStatusBadge, RoleBadge } from '../../components/StatusBadge';
import { PersonAvatar } from '../../components/PersonAvatar';
import { friendlyErrorMessage } from '../../utils/errors';

type Row = Profile & { role_record?: UserRoleRecord };

export function EmployeeManagementPage() {
  const { user, isOwner, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [rows, setRows] = useState<Row[]>([]);
  const [tab, setTab] = useState<'all' | 'approved' | 'suspended'>(
    params.get('tab') === 'approved' || params.get('tab') === 'suspended' ? params.get('tab') as 'approved' | 'suspended' : 'all'
  );
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = async () => {
    try {
      setRows(await fetchAllEmployeesWithRoles());
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  useEffect(() => {
    void load();
    // Keep pending registrations current for management users, including iOS
    // devices where backgrounded realtime connections may be suspended.
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    const poll = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const changeStatus = async (target: Row, status: Profile['status']) => {
    if (!user) return;
    setError(null);
    try {
      await updateEmployeeAccountStatus(target.id, user.id, status);
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const deleteAccount = async (target: Row) => {
    if (!isOwner || target.id === user?.id || target.role_record?.role === 'owner') return;
    const label = `${target.first_name} ${target.last_name} (${target.email})`;
    if (!window.confirm(`Permanently delete ${label}? This removes their ShiftMatch account and associated app data. This cannot be undone.`)) return;
    setError(null);
    setDeletingId(target.id);
    try {
      await deleteEmployeeAccount(target.id);
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  const toggleSupervisor = async (target: Row) => {
    if (!user || !isOwner) return;
    setError(null);
    const currentRole = target.role_record?.role || 'employee';
    const nextRole = currentRole === 'supervisor' ? 'employee' : 'supervisor';
    const perms: RolePermissions =
      nextRole === 'supervisor'
        ? {
            can_approve_registrations: true,
            can_approve_swaps: true,
            can_send_announcements: true,
            can_view_audit_logs: false,
            can_manage_config: false,
          }
        : {
            can_approve_registrations: false,
            can_approve_swaps: false,
            can_send_announcements: false,
            can_view_audit_logs: false,
            can_manage_config: false,
          };
    try {
      await setSupervisorRole(target.id, user.id, nextRole, perms);
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const messageEmployee = async (id: string) => {
    try {
      const convId = await getOrCreatePrivateConversation(id);
      navigate(`/messages/${convId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const filtered = rows
    .filter((r) => (tab === 'all' ? true : r.status === tab))
    .filter((r) => `${r.first_name} ${r.last_name} ${r.email}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-5">
      <Link to="/management" className="text-sm font-semibold text-brand-600 hover:underline">← Back to management</Link>
      <div>
        <h1 className="text-2xl font-bold">Employee Management</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Review employee accounts, suspend or reactivate access, and manage supervisor permissions. New employees can join immediately.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['all', 'approved', 'suspended'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize ${
              tab === t ? 'bg-brand-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <input
        type="search"
        className="input-field max-w-md"
        placeholder="Search by name or email…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      <div className="space-y-3">
        {filtered.map((emp) => {
          const empRole = emp.role_record?.role || 'employee';
          const isTargetOwner = empRole === 'owner';
          return (
            <div key={emp.id} className="card p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <PersonAvatar
                    name={`${emp.first_name} ${emp.last_name}`}
                    avatarUrl={emp.avatar_url}
                    onClick={emp.id !== user?.id ? () => void messageEmployee(emp.id) : undefined}
                    className="w-10 h-10"
                  />
                  <div className="min-w-0">
                    <button type="button" onClick={() => emp.id !== user?.id && void messageEmployee(emp.id)} className="font-bold text-sm text-left hover:text-brand-600">{emp.first_name} {emp.last_name}</button>
                    <div className="text-xs text-slate-500">{emp.email}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <RoleBadge role={empRole} />
                  <AccountStatusBadge status={emp.status} />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {emp.id !== user?.id && (
                  <button onClick={() => messageEmployee(emp.id)} className="btn-secondary text-xs py-1.5">
                    Message
                  </button>
                )}
                {hasPermission('can_approve_registrations') && !isTargetOwner && emp.status === 'pending' && (
                  <>
                    <button onClick={() => changeStatus(emp, 'approved')} className="btn-primary text-xs py-1.5">Approve</button>
                    <button onClick={() => changeStatus(emp, 'rejected')} className="btn-danger text-xs py-1.5">Reject</button>
                  </>
                )}
                {hasPermission('can_approve_registrations') && !isTargetOwner && emp.status === 'approved' && (
                  <button onClick={() => changeStatus(emp, 'suspended')} className="btn-secondary text-xs py-1.5 text-red-600">
                    Suspend
                  </button>
                )}
                {hasPermission('can_approve_registrations') && !isTargetOwner && (emp.status === 'suspended' || emp.status === 'rejected') && (
                  <button onClick={() => changeStatus(emp, 'approved')} className="btn-primary text-xs py-1.5">
                    Reactivate
                  </button>
                )}
                {isOwner && !isTargetOwner && emp.status === 'approved' && (
                  <button onClick={() => toggleSupervisor(emp)} className="btn-secondary text-xs py-1.5">
                    {empRole === 'supervisor' ? 'Revoke Supervisor' : 'Promote to Supervisor'}
                  </button>
                )}
                {isOwner && !isTargetOwner && emp.id !== user?.id && (
                  <button
                    onClick={() => void deleteAccount(emp)}
                    disabled={deletingId === emp.id}
                    className="btn-danger text-xs py-1.5 disabled:opacity-60"
                  >
                    {deletingId === emp.id ? 'Deleting…' : 'Delete account'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
