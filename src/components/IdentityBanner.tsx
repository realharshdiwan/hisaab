import { ArrowRight, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { formatINR } from '../lib/money.ts';
import { getGroupTypeLabel } from '../lib/onboarding.ts';
import { DEMO_MEMBER_PINS, DEMO_ROOM_ID } from '../lib/seed.ts';
import type { GroupType, Member, MemberBalance } from '../types/ledger.ts';
import { MemberAvatar } from './MemberAvatar.tsx';

interface IdentityBannerProps {
  roomId: string;
  roomName: string;
  groupType: GroupType;
  members: Member[];
  balances: MemberBalance[];
  totalGroupSpendPaise: number;
  viewerId: string;
  claimedMemberId: string | null;
  onClaimMember: (
    memberId: string,
    pin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onSwitchBackToClaimed: () => void;
  onStartNewGroup: () => void;
}

export function IdentityBanner({
  roomId,
  roomName,
  groupType,
  members,
  balances,
  totalGroupSpendPaise,
  viewerId,
  claimedMemberId,
  onClaimMember,
  onSwitchBackToClaimed,
  onStartNewGroup,
}: IdentityBannerProps) {
  const [pinTargetId, setPinTargetId] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const viewer = members.find((m) => m.id === viewerId);
  const claimed = claimedMemberId
    ? members.find((m) => m.id === claimedMemberId)
    : undefined;

  const isPreviewMode = Boolean(claimed && viewer && claimed.id !== viewer.id);
  const isUnclaimed = !claimed;
  const isDemoRoom = roomId === DEMO_ROOM_ID;

  if (!isUnclaimed && !isPreviewMode) {
    return null;
  }

  const balanceById = new Map<string, number>(
    balances.map((b) => [b.memberId, b.netPaise])
  );

  const handleTapMember = (member: Member) => {
    setPinError(null);
    setPinTargetId(member.id);
    setPinInput('');
  };

  const submitPin = async (memberId: string, pinValue: string) => {
    if (!/^\d{4}$/.test(pinValue)) {
      setPinError('Enter your 4-digit PIN.');
      return;
    }
    setSubmitting(true);
    const res = await onClaimMember(memberId, pinValue);
    setSubmitting(false);
    if (res.ok) {
      setPinTargetId(null);
      setPinInput('');
      setPinError(null);
    } else {
      setPinError(res.error ?? 'Incorrect 4-digit PIN.');
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTargetId) return;
    await submitPin(pinTargetId, pinInput.trim());
  };

  const pinTarget = pinTargetId
    ? members.find((m) => m.id === pinTargetId)
    : undefined;
  const demoHintPin =
    isDemoRoom && pinTarget ? DEMO_MEMBER_PINS[pinTarget.id] : undefined;

  return (
    <section
      aria-label="Identity selection"
      className="rounded-2xl border border-[#E7E5DF] bg-white p-4"
    >
      {pinTarget ? (
        <form onSubmit={handlePinSubmit} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <MemberAvatar
                name={pinTarget.name}
                avatarUrl={pinTarget.avatarUrl}
                memberId={pinTarget.id}
                size="xs"
              />
              <p className="truncate text-xs font-semibold text-[#111111]">
                Enter 4-digit PIN for {pinTarget.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPinTargetId(null);
                setPinError(null);
              }}
              className="min-h-[36px] shrink-0 px-2 text-xs font-medium text-[#666666] hover:text-[#111111]"
            >
              Cancel
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={4}
              autoFocus
              value={pinInput}
              onChange={(e) => {
                setPinError(null);
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
              }}
              placeholder="••••"
              aria-label={`4-digit PIN for ${pinTarget.name}`}
              className="font-mono-nums min-h-[44px] w-32 rounded-xl border border-[#E7E5DF] bg-[#F6F6F3] px-3 text-center text-base tracking-widest text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-50"
            >
              {submitting ? 'Unlocking...' : 'Unlock'}
            </button>
          </div>

          {demoHintPin && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F6F6F3] px-3 py-2">
              <span className="font-mono-nums text-[11px] text-[#666666]">
                Demo PIN for {pinTarget.name}: {demoHintPin}
              </span>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setPinInput(demoHintPin);
                  void submitPin(pinTarget.id, demoHintPin);
                }}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-white px-2.5 text-[11px] font-semibold text-[#111111] ring-1 ring-[#E7E5DF] hover:ring-[#111111]"
              >
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                <span>Quick-fill {demoHintPin}</span>
              </button>
            </div>
          )}

          {pinError && (
            <p role="alert" className="text-xs font-medium text-[#B91C1C]">
              {pinError}
            </p>
          )}
        </form>
      ) : isUnclaimed ? (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
                <span className="text-xs font-semibold text-[#111111]">
                  Join {roomName}
                </span>
                <span className="rounded-md bg-[#F6F6F3] px-2 py-0.5 text-[10px] font-medium text-[#666666]">
                  {getGroupTypeLabel(groupType)}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#666666]">
                Who are you? Tap your seat and enter your 4-digit PIN ({members.length} members ·{' '}
                <span className="font-mono-nums">{formatINR(totalGroupSpendPaise)}</span> logged).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {members.map((member) => {
              const netPaise = balanceById.get(member.id) ?? 0;
              return (
                <button
                  key={member.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleTapMember(member)}
                  className="group flex min-h-[50px] min-w-0 items-center gap-2.5 rounded-xl border border-[#E7E5DF] bg-[#F6F6F3] px-2.5 py-2 text-left transition-colors hover:border-[#111111] hover:bg-[#111111] hover:text-white"
                >
                  <MemberAvatar
                    name={member.name}
                    avatarUrl={member.avatarUrl}
                    memberId={member.id}
                    size="xs"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{member.name}</p>
                    <p className="font-mono-nums truncate text-[10px] text-[#666666] group-hover:text-[#D4D4D4]">
                      {netPaise > 0
                        ? `Owed ${formatINR(netPaise)}`
                        : netPaise < 0
                        ? `Owes ${formatINR(Math.abs(netPaise))}`
                        : 'Squared'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E5DF] pt-2.5">
            {isDemoRoom ? (
              <p className="font-mono-nums text-[11px] text-[#666666]">
                Demo PINs · Arjun 1111 · Rohan 2222 · Kabir 3333 · Dev 4444
              </p>
            ) : (
              <p className="text-[11px] text-[#666666]">
                Ask your group creator if you forgot your seat PIN.
              </p>
            )}
            <button
              type="button"
              onClick={onStartNewGroup}
              className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-[#111111] hover:underline"
            >
              <span>Start new group</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#111111]">
              Previewing {viewer?.name} (read-only)
            </p>
            <p className="text-[11px] text-[#666666]">
              Signed in as {claimed?.name} on this device.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {viewer && (
              <button
                type="button"
                onClick={() => handleTapMember(viewer)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E7E5DF] bg-[#F6F6F3] px-3 py-1.5 text-xs font-semibold text-[#111111] hover:border-[#111111]"
              >
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Act as {viewer.name}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchBackToClaimed}
              className="min-h-[40px] rounded-xl bg-[#111111] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#262626]"
            >
              Back to {claimed?.name}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
