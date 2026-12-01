import { Camera, Check, Eye, Lock, Pencil, ShieldCheck, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { compressImageFileToAvatarDataUrl } from '../lib/avatar.ts';
import { formatINR } from '../lib/money.ts';
import { DEMO_MEMBER_PINS, DEMO_ROOM_ID } from '../lib/seed.ts';
import { isValidUpiId } from '../lib/upi.ts';
import type { Member, MemberBalance } from '../types/ledger.ts';
import { MemberAvatar } from './MemberAvatar.tsx';

interface SeatSwitcherModalProps {
  roomId: string;
  roomName: string;
  members: Member[];
  balances: MemberBalance[];
  viewerId: string;
  claimedMemberId: string | null;
  onClose: () => void;
  onSelectPreview: (memberId: string) => void;
  onClaimMember: (
    memberId: string,
    pin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateOwnUpi: (memberId: string, upiId: string) => Promise<void> | void;
  onUpdateOwnAvatar: (
    memberId: string,
    avatarUrl?: string
  ) => Promise<void> | void;
}

export function SeatSwitcherModal({
  roomId,
  roomName,
  members,
  balances,
  viewerId,
  claimedMemberId,
  onClose,
  onSelectPreview,
  onClaimMember,
  onUpdateOwnUpi,
  onUpdateOwnAvatar,
}: SeatSwitcherModalProps) {
  const [pinTargetId, setPinTargetId] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [submittingPin, setSubmittingPin] = useState(false);

  const claimedMember = claimedMemberId
    ? members.find((m) => m.id === claimedMemberId)
    : undefined;

  const [editingUpi, setEditingUpi] = useState(false);
  const [upiDraft, setUpiDraft] = useState(claimedMember?.upiId ?? '');
  const [upiError, setUpiError] = useState<string | null>(null);
  const [upiSaved, setUpiSaved] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const balanceById = new Map<string, number>(
    balances.map((b) => [b.memberId, b.netPaise])
  );
  const isDemoRoom = roomId === DEMO_ROOM_ID;
  const pinTarget = pinTargetId
    ? members.find((m) => m.id === pinTargetId)
    : undefined;
  const demoHintPin =
    isDemoRoom && pinTarget ? DEMO_MEMBER_PINS[pinTarget.id] : undefined;

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTargetId) return;
    if (!/^\d{4}$/.test(pinInput.trim())) {
      setPinError('Enter your 4-digit PIN.');
      return;
    }
    setSubmittingPin(true);
    const res = await onClaimMember(pinTargetId, pinInput.trim());
    setSubmittingPin(false);
    if (res.ok) {
      setPinTargetId(null);
      setPinInput('');
      setPinError(null);
      onClose();
    } else {
      setPinError(res.error ?? 'Incorrect 4-digit PIN.');
    }
  };

  const handleSaveOwnUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimedMember) return;
    const cleaned = upiDraft.trim();
    if (cleaned && !isValidUpiId(cleaned)) {
      setUpiError('Enter a valid UPI ID (e.g., name@okicici).');
      return;
    }
    setUpiError(null);
    await onUpdateOwnUpi(claimedMember.id, cleaned);
    setEditingUpi(false);
    setUpiSaved(true);
    window.setTimeout(() => setUpiSaved(false), 2000);
  };

  const handleAvatarFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !claimedMember) return;
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      const compressed = await compressImageFileToAvatarDataUrl(file);
      await onUpdateOwnAvatar(claimedMember.id, compressed);
    } catch (err) {
      setAvatarError(
        err instanceof Error ? err.message : 'Could not update profile photo.'
      );
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!claimedMember) return;
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      await onUpdateOwnAvatar(claimedMember.id, undefined);
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="seat-switcher-title"
        className="animate-sheet-up flex max-h-[90vh] w-full max-w-[460px] flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-2xl"
      >
        <div className="pt-2.5 sm:hidden" aria-hidden="true">
          <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3CB]" />
        </div>

        <div className="flex items-center justify-between border-b border-[#E7E5DF] px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="seat-switcher-title"
              className="text-base font-semibold text-[#111111]"
            >
              People in {roomName}
            </h2>
            <p className="text-xs text-[#666666]">
              {claimedMember
                ? `Signed in as ${claimedMember.name}`
                : 'Unlock your seat with your 4-digit PIN'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close member switcher"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {pinTarget && (
            <form
              onSubmit={handlePinSubmit}
              className="space-y-3 rounded-2xl bg-[#F6F6F3] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                  <Lock className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                  <span>Enter 4-digit PIN for {pinTarget.name}</span>
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setPinTargetId(null);
                    setPinError(null);
                  }}
                  className="min-h-[32px] text-xs font-medium text-[#666666] hover:text-[#111111]"
                >
                  Cancel
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  value={pinInput}
                  onChange={(e) => {
                    setPinError(null);
                    setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                  }}
                  placeholder="••••"
                  aria-label={`4-digit PIN for ${pinTarget.name}`}
                  className="font-mono-nums min-h-[44px] w-32 rounded-xl border border-[#E7E5DF] bg-white px-3 text-center text-base tracking-widest text-[#111111] focus:border-[#111111] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={submittingPin}
                  className="min-h-[44px] flex-1 rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-50"
                >
                  {submittingPin ? 'Unlocking...' : 'Verify & Unlock'}
                </button>
              </div>
              {demoHintPin && (
                <p className="font-mono-nums text-[11px] text-[#666666]">
                  Demo PIN for {pinTarget.name}: {demoHintPin}
                </p>
              )}
              {pinError && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {pinError}
                </p>
              )}
            </form>
          )}

          {claimedMember && (
            <div className="divide-y divide-[#E7E5DF] rounded-2xl bg-[#F6F6F3]">
              {/* Own Profile Photo */}
              <div className="p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <MemberAvatar
                      name={claimedMember.name}
                      avatarUrl={claimedMember.avatarUrl}
                      memberId={claimedMember.id}
                      size="md"
                      tone="dark"
                    />
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#666666]">
                        Your profile photo
                      </p>
                      <p className="truncate text-xs font-medium text-[#111111]">
                        {claimedMember.avatarUrl
                          ? 'Visible to everyone in this group'
                          : 'Using your initials right now'}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      aria-label={`Upload profile photo for ${claimedMember.name}`}
                      onChange={handleAvatarFileChange}
                      className="sr-only"
                    />
                    <button
                      type="button"
                      disabled={avatarBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-medium text-[#111111] ring-1 ring-[#E7E5DF] hover:ring-[#111111]/40 disabled:opacity-50"
                    >
                      <Camera className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                      <span>
                        {avatarBusy
                          ? 'Saving...'
                          : claimedMember.avatarUrl
                          ? 'Change'
                          : 'Upload'}
                      </span>
                    </button>
                    {claimedMember.avatarUrl && (
                      <button
                        type="button"
                        disabled={avatarBusy}
                        onClick={handleRemoveAvatar}
                        aria-label="Remove profile photo"
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white text-[#666666] ring-1 ring-[#E7E5DF] hover:text-[#B91C1C] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                {avatarError && (
                  <p role="alert" className="mt-2 text-xs font-medium text-[#B91C1C]">
                    {avatarError}
                  </p>
                )}
              </div>

              {/* Own UPI ID */}
              <div className="p-3.5">
                {editingUpi ? (
                  <form onSubmit={handleSaveOwnUpi} className="space-y-2.5">
                    <label
                      htmlFor="own-upi-input"
                      className="block text-xs font-medium text-[#111111]"
                    >
                      Your UPI ID ({claimedMember.name})
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="own-upi-input"
                        type="text"
                        value={upiDraft}
                        onChange={(e) => {
                          setUpiError(null);
                          setUpiDraft(e.target.value);
                        }}
                        placeholder="e.g., name@okicici"
                        className="font-mono-nums min-h-[44px] flex-1 rounded-xl border border-[#E7E5DF] bg-white px-3 text-xs text-[#111111] placeholder:text-[#999999] focus:border-[#111111] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="min-h-[44px] shrink-0 rounded-xl bg-[#111111] px-4 text-xs font-semibold text-white hover:bg-[#262626]"
                      >
                        Save
                      </button>
                    </div>
                    {upiError && (
                      <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                        {upiError}
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#666666]">
                        Your receiving UPI ID
                      </p>
                      <p className="font-mono-nums truncate text-xs font-medium text-[#111111]">
                        {claimedMember.upiId || 'Not set yet — add so friends can pay you'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUpiDraft(claimedMember.upiId ?? '');
                        setUpiError(null);
                        setEditingUpi(true);
                      }}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl bg-white px-3 text-xs font-medium text-[#111111] ring-1 ring-[#E7E5DF] hover:ring-[#111111]/40"
                    >
                      {upiSaved ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                          <span>Saved</span>
                        </>
                      ) : (
                        <>
                          <Pencil className="h-3 w-3 text-[#666666]" aria-hidden="true" />
                          <span>{claimedMember.upiId ? 'Edit' : 'Add UPI'}</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="divide-y divide-[#E7E5DF]">
            {members.map((member) => {
              const netPaise = balanceById.get(member.id) ?? 0;
              const isClaimed = member.id === claimedMemberId;
              const isViewing = member.id === viewerId;

              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <MemberAvatar
                      name={member.name}
                      avatarUrl={member.avatarUrl}
                      memberId={member.id}
                      size="md"
                      tone={isClaimed ? 'dark' : 'muted'}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#111111]">
                        {member.name}
                        {isClaimed && (
                          <span className="ml-1.5 text-xs font-normal text-[#15803D]">
                            · Signed in
                          </span>
                        )}
                      </p>
                      <p className="font-mono-nums text-xs text-[#666666]">
                        {netPaise === 0
                          ? 'Squared up (₹0)'
                          : netPaise > 0
                          ? `Owed ${formatINR(netPaise)}`
                          : `Owes ${formatINR(Math.abs(netPaise))}`}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {!isViewing && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPreview(member.id);
                          onClose();
                        }}
                        aria-label={`View as ${member.name}`}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#F6F6F3] px-3 text-xs font-medium text-[#111111] transition-colors hover:bg-[#ECEAE4]"
                      >
                        <Eye className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                        <span>View</span>
                      </button>
                    )}

                    {isClaimed ? (
                      isViewing ? (
                        <span className="inline-flex min-h-[40px] items-center gap-1 px-2 text-xs font-medium text-[#15803D]">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Active</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectPreview(member.id);
                            onClose();
                          }}
                          className="min-h-[40px] rounded-xl bg-[#111111] px-3 text-xs font-semibold text-white hover:bg-[#262626]"
                        >
                          Switch back
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setPinError(null);
                          setPinInput('');
                          setPinTargetId(member.id);
                        }}
                        aria-label={`Unlock ${member.name}`}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#E7E5DF] bg-white px-3 text-xs font-semibold text-[#111111] transition-colors hover:border-[#111111]"
                      >
                        <Lock className="h-3 w-3 text-[#666666]" aria-hidden="true" />
                        <span>Unlock</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
