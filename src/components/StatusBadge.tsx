import type { AccountStatus, AppRole, MatchCategory, OfferStatus, SwapStatus } from '../types/database';

export function MatchBadge({ category }: { category: MatchCategory }) {
  if (category === 'great') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
        ● Perfect Match
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 dark:bg-blue-900/40 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
      ● Good Match
    </span>
  );
}

export function OfferStatusBadge({ status }: { status: OfferStatus }) {
  const styles: Record<OfferStatus, string> = {
    draft: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    published: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
    matched: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    pending_swap: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    completed: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300',
    withdrawn: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status]}`}>
      {status.replace('_', ' ')}
    </span>
  );
}

export function SwapStatusBadge({ status }: { status: SwapStatus }) {
  const styles: Record<SwapStatus, string> = {
    pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    accepted_by_colleague: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
    awaiting_management: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
    approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    rejected_by_colleague: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    rejected_by_management: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    cancelled: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status]}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function AccountStatusBadge({ status }: { status: AccountStatus }) {
  const styles: Record<AccountStatus, string> = {
    pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    suspended: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status]}`}>
      {status}
    </span>
  );
}

export function RoleBadge({ role }: { role: AppRole }) {
  const styles: Record<AppRole, string> = {
    owner: 'bg-brand-600 text-white',
    supervisor: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300',
    employee: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[role]}`}>
      {role}
    </span>
  );
}
