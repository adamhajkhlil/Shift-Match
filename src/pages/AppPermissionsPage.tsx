import { Link } from 'react-router-dom';
import { AndroidPermissionSettings } from '../components/AndroidPermissionManager';

export function AppPermissionsPage() {
  return <div className="max-w-2xl space-y-4">
    <div><Link to="/profile" className="text-sm text-brand-600">← Profile & Settings</Link><h1 className="mt-2 text-2xl font-bold">Notifications & App Permissions</h1><p className="mt-1 text-sm text-slate-500">Review the access ShiftMatch needs for reliable alerts and calls.</p></div>
    <AndroidPermissionSettings />
  </div>;
}
