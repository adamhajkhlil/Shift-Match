import { useEffect, useState } from 'react';

interface PersonAvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  onClick?: () => void;
  className?: string;
}

export function PersonAvatar({ name, avatarUrl, size = 'md', onClick, className = '' }: PersonAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [avatarUrl]);
  const initials = (name || '?').trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';
  const sizeClass = size === 'xs' ? 'w-6 h-6 text-[9px]' : size === 'sm' ? 'w-8 h-8 text-[10px]' : size === 'xl' ? 'w-24 h-24 text-3xl' : size === 'lg' ? 'w-12 h-12 text-sm' : 'w-10 h-10 text-xs';
  const content = avatarUrl && !imageFailed
    ? <img src={avatarUrl} alt={name ? `${name} profile picture` : 'Profile picture'} className="w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} />
    : <span aria-hidden="true">{initials}</span>;
  const classes = `shrink-0 overflow-hidden rounded-full bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 font-bold flex items-center justify-center ${sizeClass} ${className}`;
  if (onClick) return <button type="button" onClick={onClick} aria-label={name ? `Message ${name}` : 'Open profile'} className={`${classes} focus:outline-none focus:ring-2 focus:ring-brand-500`}>{content}</button>;
  return <span className={classes}>{content}</span>;
}
