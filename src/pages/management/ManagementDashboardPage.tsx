import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { fetchManagementOverview } from '../../services/managementService';
import { RoleBadge } from '../../components/StatusBadge';

export function ManagementDashboardPage() {
  const { role, hasPermission } = useAuth();
  const [stats, setStats] = useState({
    totalEmployees: 0,
    pendingRegistrations: 0,
    activeEmployees: 0,
    suspendedEmployees: 0,
    totalOffers: 0,
    totalMatches: 0,
    pendingSwaps: 0,
    completedSwaps: 0,
  });

  useEffect(() => {
    fetchManagementOverview().then(setStats).catch(() => {});
  }, []);

  const cards = [
    { label: 'Total Employees', value: stats.totalEmployees, to: '/management/employees' },
    { label: 'Pending Approvals', value: stats.pendingRegistrations, to: '/management/employees?tab=pending', highlight: stats.pendingRegistrations > 0 },
    { label: 'Active Employees', value: stats.activeEmployees, to: '/management/employees' },
    { label: 'Suspended', value: stats.suspendedEmployees, to: '/management/employees' },
    { label: 'Active Offers', value: stats.totalOffers, to: '/management/schedules' },
    { label: 'Active Matches', value: stats.totalMatches, to: '/management/schedules' },
    { label: 'Pending Swaps', value: stats.pendingSwaps, to: '/management/swaps', highlight: stats.pendingSwaps > 0 },
    { label: 'Completed Swaps', value: stats.completedSwaps, to: '/management/swaps' },
  ];

  const links = [
    { to: '/management/employees', label: 'Employees & Approvals', desc: 'Approve, reject, suspend, or promote supervisors.' },
    { to: '/management/schedules', label: 'Schedule Overview', desc: 'Inspect all weekly offers and working hours.' },
    { to: '/management/swaps', label: 'Swap Approvals', desc: 'Approve or reject agreed employee swaps.' },
    { to: '/attendance', label: 'Attendance & History', desc: 'Review and record employee attendance.' },
    { to: '/management/teams', label: 'Team Management', desc: 'Create teams, assign employees and appoint team managers.' },
    ...(hasPermission('can_send_announcements')
      ? [{ to: '/management/announcements', label: 'Announcement Composer', desc: 'Broadcast updates to everyone or selected staff.' }]
      : []),
    ...(hasPermission('can_manage_config')
      ? [{ to: '/management/config', label: 'Application Settings', desc: 'Timezone, contract-specific shift rules, and approval settings.' }]
      : []),
    ...(hasPermission('can_view_audit_logs')
      ? [{ to: '/management/audit-log', label: 'Audit Log', desc: 'Inspect system activity and management actions.' }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Management Dashboard</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Workspace overview and authorized controls.</p>
        </div>
        <RoleBadge role={role} />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((c) => (
          <Link
            key={c.label}
            to={c.to}
            className={`card p-4 hover:border-brand-400 transition-colors ${
              c.highlight ? 'border-amber-400 bg-amber-50/40 dark:bg-amber-950/20' : ''
            }`}
          >
            <div className="text-xs font-medium text-slate-500">{c.label}</div>
            <div className="mt-1 text-2xl font-bold">{c.value}</div>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {links.map((item) => (
          <Link key={item.to} to={item.to} className="card p-5 hover:border-brand-400 transition-colors space-y-1">
            <h2 className="font-bold text-base">{item.label}</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">{item.desc}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
