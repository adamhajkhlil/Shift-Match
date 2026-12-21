import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { fetchAnnouncements, markAnnouncementRead } from '../services/messageService';
import type { Announcement } from '../types/database';
import { formatTimestampLocal } from '../utils/schedule';
import { EmptyState } from '../components/EmptyState';
import { PersonAvatar } from '../components/PersonAvatar';

export function AnnouncementsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      setItems(await fetchAnnouncements(user.id));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [user]);

  const handleMarkRead = async (id: string) => {
    if (!user) return;
    await markAnnouncementRead(id, user.id);
    setItems((prev) => prev.map((a) => (a.id === id ? { ...a, read_at: new Date().toISOString() } : a)));
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Announcements</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Official messages from the Owner and authorized supervisors.</p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading announcements…</p>
      ) : items.length === 0 ? (
        <EmptyState title="No announcements" description="Official management updates will appear here." />
      ) : (
        <div className="space-y-3">
          {items.map((a) => (
            <div
              key={a.id}
              className={`card p-5 border-l-4 ${
                a.read_at ? 'border-l-slate-300 dark:border-l-slate-700' : 'border-l-brand-600 bg-brand-50/40 dark:bg-brand-950/20'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-brand-700 dark:text-brand-300 mb-1">
                    Official Announcement
                  </span>
                  <h2 className="text-base font-bold">{a.title}</h2>
                </div>
                {!a.read_at && (
                  <button onClick={() => handleMarkRead(a.id)} className="text-xs font-semibold text-brand-600 hover:underline shrink-0">
                    Mark read
                  </button>
                )}
              </div>
              <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{a.body}</p>
              <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                {a.sender && <PersonAvatar name={a.sender.first_name + " " + a.sender.last_name} avatarUrl={a.sender.avatar_url} size="sm" />}
                Posted by {a.sender ? `${a.sender.first_name} ${a.sender.last_name}` : 'Management'} · {formatTimestampLocal(a.created_at)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
