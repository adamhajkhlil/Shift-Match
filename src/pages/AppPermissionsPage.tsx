import { Link } from 'react-router-dom';
import { AndroidPermissionSettings } from '../components/AndroidPermissionManager';

export function AppPermissionsPage() {
  return <div className="max-w-2xl space-y-4">
    <div><Link to="/profile" className="text-sm text-brand-600">← Profile & Settings</Link><h1 className="mt-2 text-2xl font-bold">App Permissions</h1><p className="mt-1 text-sm text-slate-500">Manage Android permissions for microphone, camera, notifications and call display access.</p></div>
    <AndroidPermissionSettings />
  </div>;
}
