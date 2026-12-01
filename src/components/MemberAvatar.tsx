import { useEffect, useState } from 'react';
import { getAvatarInitials, getEditorialAvatarTone } from '../lib/avatar.ts';

interface MemberAvatarProps {
  name: string;
  avatarUrl?: string;
  memberId?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  tone?: 'light' | 'dark' | 'muted';
}

export function MemberAvatar({
  name,
  avatarUrl,
  memberId,
  size = 'sm',
  tone = 'muted',
}: MemberAvatarProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const sizeClass =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'md'
      ? 'h-9 w-9 text-xs'
      : size === 'lg'
      ? 'h-11 w-11 text-sm'
      : 'h-7 w-7 text-[11px]';

  const hasPhoto = Boolean(avatarUrl && !imgError);

  if (hasPhoto) {
    const ringClass =
      tone === 'light'
        ? 'ring-1 ring-white/25 bg-white/10'
        : 'ring-1 ring-black/10 bg-[#ECEAE4]';

    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ${sizeClass} ${ringClass}`}
      >
        <img
          src={avatarUrl}
          alt=""
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      </span>
    );
  }

  const editorialTone = getEditorialAvatarTone(memberId ?? name);
  const toneClass =
    tone === 'dark'
      ? 'bg-[#111111] text-[#FAFAF9]'
      : tone === 'light'
      ? 'bg-white/15 text-[#FAFAF9] ring-1 ring-white/15'
      : `${editorialTone.bgClass} ${editorialTone.textClass}`;

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold tracking-tight ${sizeClass} ${toneClass}`}
    >
      {getAvatarInitials(name)}
    </span>
  );
}
