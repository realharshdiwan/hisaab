import { Check, ChevronDown, Share2, SlidersHorizontal } from 'lucide-react';
import type { Member } from '../types/ledger.ts';
import { MemberAvatar } from './MemberAvatar.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface HeaderBarProps {
  roomName: string;
  members: Member[];
  viewerId: string;
  claimedMemberId: string | null;
  copiedLink: boolean;
  onOpenSeatSwitcher: () => void;
  onShareLink: () => void;
  onOpenRoomSettings: () => void;
}

export function HeaderBar({
  roomName,
  members,
  viewerId,
  claimedMemberId,
  copiedLink,
  onOpenSeatSwitcher,
  onShareLink,
  onOpenRoomSettings,
}: HeaderBarProps) {
  const viewer = members.find((m) => m.id === viewerId) ?? members[0];
  const isViewerClaimed = Boolean(viewer && viewer.id === claimedMemberId);

  return (
    <header className="sticky top-0 z-30 h-[52px] border-b border-[#E7E5DF] bg-[#F6F6F3]/90 backdrop-blur-md">
      <div className="mx-auto flex h-full w-full max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Zone 1: Brand wordmark + Group switcher */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <span className="shrink-0 whitespace-nowrap text-base font-bold tracking-tight text-[#111111]">
            Hisaab
          </span>
          <span className="text-[#CFCBC2]" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            onClick={onOpenRoomSettings}
            className="inline-flex min-h-[40px] min-w-0 items-center gap-1 rounded-xl px-1.5 py-1 text-left text-xs font-medium text-[#555555] transition-colors hover:bg-white hover:text-[#111111] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            aria-label={`Manage group ${roomName}`}
          >
            <span className="truncate">{roomName}</span>
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>

        {/* Zone 2 & 3: Share & Member Seat Trigger */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <PWAInstallButton variant="compact" />

          <button
            type="button"
            onClick={onShareLink}
            aria-label="Share group link"
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E7E5DF] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            {copiedLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Share2 className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                <span className="hidden sm:inline">Share</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSeatSwitcher}
            aria-label={`Viewing as ${viewer?.name ?? 'member'}. Switch or unlock seat`}
            data-testid="seat-switcher-trigger"
            className="inline-flex min-h-[40px] max-w-[150px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E7E5DF] bg-white py-1 pl-1.5 pr-2.5 text-xs font-semibold text-[#111111] transition-colors hover:border-[#111111]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            <MemberAvatar
              name={viewer?.name ?? '?'}
              avatarUrl={viewer?.avatarUrl}
              memberId={viewer?.id}
              size="xs"
              tone={isViewerClaimed ? 'dark' : 'muted'}
            />
            <span className="truncate">{viewer?.name ?? 'Select'}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#666666]" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
