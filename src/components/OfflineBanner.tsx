import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { formatTimestampLocal } from '../utils/schedule';

export function OfflineBanner({ syncedAt }: { syncedAt?: string | null }) {
  const { isOnline } = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2"
    >
      <span className="font-medium">
        Offline mode — showing last saved data. New messages or swaps cannot be submitted until reconnected.
      </span>
      {syncedAt && <span className="shrink-0 opacity-80">Last sync: {formatTimestampLocal(syncedAt)}</span>}
    </div>
  );
}
