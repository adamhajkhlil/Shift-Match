import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchAuditLogs } from '../../services/managementService';
import type { AuditLog } from '../../types/database';
import { formatTimestampLocal } from '../../utils/schedule';

export function AuditLogPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);

  useEffect(() => {
    fetchAuditLogs().then(setLogs).catch(() => {});
  }, []);

  return (
    <div className="space-y-5">
      <Link to="/management" className="text-sm font-semibold text-brand-600 hover:underline">← Back to management</Link>
      <div>
        <h1 className="text-2xl font-bold">System Audit Log</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Record of important management and security actions (no passwords or secrets logged).</p>
      </div>

      <div className="space-y-2">
        {logs.map((l) => (
          <div key={l.id} className="card p-4 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-sm">{l.action}</span>
              <span className="text-slate-500 ml-2">({l.entity_type})</span>
              <div className="text-slate-500 mt-0.5">
                By: {l.actor ? `${l.actor.first_name} ${l.actor.last_name}` : 'System'}
              </div>
            </div>
            <span className="text-slate-400">{formatTimestampLocal(l.created_at)}</span>
          </div>
        ))}
        {logs.length === 0 && <div className="card p-6 text-sm text-slate-500 text-center">No audit entries yet.</div>}
      </div>
    </div>
  );
}
