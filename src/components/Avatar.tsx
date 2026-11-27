import { useState } from 'react';
import type { UserRole } from '../types';

interface AvatarProps {
  name: string;
  src?: string | null;
  role?: UserRole;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  hasStoryRing?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-xs',
  sm: 'w-9 h-9 text-sm',
  md: 'w-11 h-11 text-base',
  lg: 'w-16 h-16 text-xl',
  xl: 'w-24 h-24 text-3xl',
};

export function Avatar({
  name,
  src,
  role = 'user',
  size = 'md',
  hasStoryRing = false,
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const initial = (name.trim()[0] || 'م').toUpperCase();
  const sizeClass = SIZE_CLASSES[size];

  const bgTone =
    role === 'admin'
      ? 'bg-rose-600 text-white'
      : 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100';

  const core =
    src && !imgError ? (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${sizeClass} rounded-full object-cover shrink-0 bg-zinc-100 dark:bg-zinc-800`}
      />
    ) : (
      <div
        aria-label={name}
        className={`${sizeClass} ${bgTone} rounded-full flex items-center justify-center font-display font-bold shrink-0 select-none`}
      >
        {initial}
      </div>
    );

  if (!hasStoryRing) return core;

  return (
    <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-rose-600 shrink-0">
      <div className="p-[2px] rounded-full bg-white dark:bg-[#141417]">{core}</div>
    </div>
  );
}
