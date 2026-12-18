import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

export function ProtectedRoute({
  children,
  requireManagement = false,
  requireOwner = false,
}: {
  children: ReactNode;
  requireManagement?: boolean;
  requireOwner?: boolean;
}) {
  const { loading, user, profile, isManagement, isOwner } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-medium text-slate-500">Loading ShiftMatch…</div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  if (!profile) return <Navigate to="/register" replace />;
  if (profile.status !== 'approved') return <Navigate to="/pending" replace />;
  if (requireOwner && !isOwner) return <Navigate to="/" replace />;
  if (requireManagement && !isManagement) return <Navigate to="/" replace />;

  return <>{children}</>;
}
