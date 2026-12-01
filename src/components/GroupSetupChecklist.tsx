import { Check, CheckCircle2, Circle, Copy, Plus, Share2, Wallet, X } from 'lucide-react';
import { useState } from 'react';
import { buildGroupInviteMessage } from '../lib/onboarding.ts';
import type { Member } from '../types/ledger.ts';

interface GroupSetupChecklistProps {
  roomId: string;
  roomName: string;
  claimedMember: Member;
  allMembers: Member[];
  createdPins?: Record<string, string>;
  onAddExpense: () => void;
  onOpenSeatSwitcher: () => void;
  onDismiss: () => void;
}

export function GroupSetupChecklist({
  roomId,
  roomName,
  claimedMember,
  allMembers,
  createdPins,
  onAddExpense,
  onOpenSeatSwitcher,
  onDismiss,
}: GroupSetupChecklistProps) {
  const [copiedInvite, setCopiedInvite] = useState(false);

  const hasUpi = Boolean(claimedMember.upiId);

  const handleCopyInvite = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    const roomUrl = url.toString();

    const pinList = createdPins
      ? allMembers
          .filter((m) => m.id !== claimedMember.id && createdPins[m.id])
          .map((m) => ({ name: m.name, pin: createdPins[m.id] }))
      : undefined;

    const text = buildGroupInviteMessage({
      roomName,
      roomUrl,
      creatorName: claimedMember.name,
      memberPins: pinList,
    });

    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard fallback ignored
    }
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2400);
  };

  return (
    <section
      aria-label="Group setup checklist"
      className="rounded-2xl border border-[#E7E5DF] bg-white p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[#111111]">
            {roomName} is ready
          </p>
          <p className="mt-0.5 text-xs text-[#666666]">
            {createdPins
              ? 'Send the link & seat PINs to your group, then log your first bill.'
              : 'Share the invite link and add your first expense.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss checklist"
          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-[#666666] hover:bg-[#F6F6F3] hover:text-[#111111]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F6F6F3] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Share2 className="h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111111]">
                {createdPins ? 'Share invite link + seat PINs' : 'Share group invite link'}
              </p>
              <p className="text-[11px] text-[#666666]">
                Paste straight into WhatsApp
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyInvite()}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl bg-white px-3 text-xs font-semibold text-[#111111] ring-1 ring-[#E7E5DF] hover:ring-[#111111]"
          >
            {copiedInvite ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                <span>{createdPins ? 'Copy Invite + PINs' : 'Copy Invite'}</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F6F6F3] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {hasUpi ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
            ) : (
              <Wallet className="h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111111]">
                {hasUpi ? 'Receiving UPI ID saved' : 'Add your receiving UPI ID'}
              </p>
              <p className="truncate text-[11px] text-[#666666]">
                {hasUpi
                  ? claimedMember.upiId
                  : 'So friends can pay you in 1 tap'}
              </p>
            </div>
          </div>
          {!hasUpi && (
            <button
              type="button"
              onClick={onOpenSeatSwitcher}
              className="min-h-[36px] shrink-0 rounded-xl bg-white px-3 text-xs font-semibold text-[#111111] ring-1 ring-[#E7E5DF] hover:ring-[#111111]"
            >
              Add UPI
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F6F6F3] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Circle className="h-4 w-4 shrink-0 text-[#666666]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111111]">
                Log your first shared expense
              </p>
              <p className="text-[11px] text-[#666666]">
                Equal, exact ₹, shares, or items
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onAddExpense}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl bg-[#111111] px-3 text-xs font-semibold text-white hover:bg-[#262626]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Bill</span>
          </button>
        </div>
      </div>
    </section>
  );
}
