import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { compressImageFileToAvatarDataUrl } from '../lib/avatar.ts';
import { formatINR } from '../lib/money.ts';
import { GROUP_TYPE_OPTIONS, generateSeatPin } from '../lib/onboarding.ts';
import { DEMO_MEMBER_PINS } from '../lib/seed.ts';
import { createId } from '../lib/storage.ts';
import { isValidUpiId } from '../lib/upi.ts';
import type { GroupType, Member, MemberBalance } from '../types/ledger.ts';
import { MemberAvatar } from './MemberAvatar.tsx';

export type OnboardingStartStep = 'welcome' | 'create-group';

interface FriendDraft {
  id: string;
  name: string;
  upiId: string;
  pin: string;
}

interface OnboardingModalProps {
  initialStep?: OnboardingStartStep;
  demoRoomName: string;
  demoMembers: Member[];
  demoBalances: MemberBalance[];
  onClose: () => void;
  onQuickEnterDemo: (
    memberId: string,
    pin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onCreateRoom: (created: {
    name: string;
    groupType: GroupType;
    members: Array<{
      id: string;
      name: string;
      upiId?: string;
      avatarUrl?: string;
      pin: string;
    }>;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function OnboardingModal({
  initialStep = 'welcome',
  demoRoomName,
  demoMembers,
  demoBalances,
  onClose,
  onQuickEnterDemo,
  onCreateRoom,
}: OnboardingModalProps) {
  const [step, setStep] = useState<'welcome' | 'create-group' | 'create-members'>(
    initialStep
  );
  const [enteringMemberId, setEnteringMemberId] = useState<string | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  // Step 1: Group & Creator Seat
  const [groupType, setGroupType] = useState<GroupType>('flat');
  const [roomName, setRoomName] = useState('');
  const [creatorName, setCreatorName] = useState('');
  const [creatorUpi, setCreatorUpi] = useState('');
  const [creatorPin, setCreatorPin] = useState(() => generateSeatPin());
  const [showCreatorPin, setShowCreatorPin] = useState(true);
  const [creatorAvatar, setCreatorAvatar] = useState<string | undefined>(
    undefined
  );
  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: Friends / Flatmates
  const [friends, setFriends] = useState<FriendDraft[]>(() => [
    { id: createId('m'), name: '', upiId: '', pin: generateSeatPin() },
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const balanceById = new Map<string, number>(
    demoBalances.map((b) => [b.memberId, b.netPaise])
  );
  const activeTypeOption =
    GROUP_TYPE_OPTIONS.find((t) => t.id === groupType) ?? GROUP_TYPE_OPTIONS[0];

  const handleDemoTap = async (member: Member) => {
    const demoPin = DEMO_MEMBER_PINS[member.id];
    if (!demoPin) return;
    setDemoError(null);
    setEnteringMemberId(member.id);
    const res = await onQuickEnterDemo(member.id, demoPin);
    setEnteringMemberId(null);
    if (!res.ok) {
      setDemoError(res.error ?? 'Could not unlock demo seat.');
    }
  };

  const handleCreatorAvatarChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    setAvatarBusy(true);
    try {
      const dataUrl = await compressImageFileToAvatarDataUrl(file);
      setCreatorAvatar(dataUrl);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not process that photo.'
      );
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleNextToFriends = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRoom = roomName.trim();
    const cleanCreator = creatorName.trim();
    const cleanUpi = creatorUpi.trim();
    const cleanPin = creatorPin.trim();

    if (!cleanRoom) {
      setFormError('Give your group a name (or tap a starter above).');
      return;
    }
    if (!cleanCreator) {
      setFormError('Enter your name so friends know whose seat this is.');
      return;
    }
    if (cleanUpi && !isValidUpiId(cleanUpi)) {
      setFormError(`"${cleanUpi}" does not look like a valid UPI ID.`);
      return;
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      setFormError('Pick a 4-digit PIN for your own seat.');
      return;
    }
    setFormError(null);
    setStep('create-members');
  };

  const handleAddFriend = () => {
    if (friends.length >= 11) return;
    setFormError(null);
    setFriends((prev) => [
      ...prev,
      { id: createId('m'), name: '', upiId: '', pin: generateSeatPin() },
    ]);
  };

  const handleAutoFillFriendPins = () => {
    setFormError(null);
    setFriends((prev) =>
      prev.map((friend) => ({
        ...friend,
        pin: generateSeatPin(),
      }))
    );
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRoom = roomName.trim();
    const cleanCreator = creatorName.trim();
    const cleanCreatorUpi = creatorUpi.trim();
    const cleanCreatorPin = creatorPin.trim();

    const seenNames = new Set<string>([cleanCreator.toLowerCase()]);
    const membersPayload: Array<{
      id: string;
      name: string;
      upiId?: string;
      avatarUrl?: string;
      pin: string;
    }> = [
      {
        id: createId('m'),
        name: cleanCreator,
        upiId: cleanCreatorUpi || undefined,
        avatarUrl: creatorAvatar,
        pin: cleanCreatorPin,
      },
    ];

    for (let i = 0; i < friends.length; i++) {
      const f = friends[i];
      const name = f.name.trim();
      const upi = f.upiId.trim();
      const pin = f.pin.trim();

      if (!name) {
        setFormError(`Enter a name for person #${i + 2}.`);
        return;
      }
      if (seenNames.has(name.toLowerCase())) {
        setFormError(
          `Duplicate name "${name}". Give each member a distinct name or nickname.`
        );
        return;
      }
      seenNames.add(name.toLowerCase());
      if (upi && !isValidUpiId(upi)) {
        setFormError(`"${upi}" is not a valid UPI ID (e.g., name@okicici).`);
        return;
      }
      if (!/^\d{4}$/.test(pin)) {
        setFormError(`Set a 4-digit PIN for "${name}" (or tap Auto-fill PINs).`);
        return;
      }
      membersPayload.push({
        id: f.id,
        name,
        upiId: upi || undefined,
        pin,
      });
    }

    setFormError(null);
    setSubmitting(true);
    const res = await onCreateRoom({
      name: cleanRoom,
      groupType,
      members: membersPayload,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error ?? 'Could not create group right now.');
    }
  };

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="animate-sheet-up flex max-h-[92vh] w-full max-w-[500px] flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl"
      >
        <div className="pt-2.5 sm:hidden" aria-hidden="true">
          <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3CB]" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E7E5DF] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {step !== 'welcome' && (
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setStep(step === 'create-members' ? 'create-group' : 'welcome');
                }}
                aria-label="Go back"
                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-[#666666] hover:bg-[#F6F6F3] hover:text-[#111111]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <div className="min-w-0">
              <h2
                id="onboarding-title"
                className="text-base font-bold tracking-tight text-[#111111]"
              >
                {step === 'welcome'
                  ? 'Welcome to Hisaab'
                  : step === 'create-group'
                  ? 'Start a New Group'
                  : 'Add People & PINs'}
              </h2>
              <p className="text-xs text-[#666666]">
                {step === 'welcome'
                  ? 'Split bills down to the paisa. Settle in 1 tap via UPI.'
                  : step === 'create-group'
                  ? 'Step 1 of 2 · Name your ledger & claim your seat'
                  : `Step 2 of 2 · Who shares "${roomName.trim() || 'this group'}"?`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close welcome guide"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {step === 'welcome' && (
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {/* Value Strip */}
            <div className="grid grid-cols-3 gap-2 rounded-2xl bg-[#F6F6F3] p-3 text-center">
              <div className="space-y-1 px-1">
                <Sparkles className="mx-auto h-4 w-4 text-[#111111]" aria-hidden="true" />
                <p className="text-[11px] font-semibold text-[#111111]">Exact splits</p>
                <p className="text-[10px] leading-tight text-[#666666]">
                  Equal, ₹, shares &amp; items
                </p>
              </div>
              <div className="space-y-1 border-x border-[#E7E5DF] px-1">
                <Lock className="mx-auto h-4 w-4 text-[#111111]" aria-hidden="true" />
                <p className="text-[11px] font-semibold text-[#111111]">Seat PINs</p>
                <p className="text-[10px] leading-tight text-[#666666]">
                  Nobody settles as you
                </p>
              </div>
              <div className="space-y-1 px-1">
                <CheckCircle2 className="mx-auto h-4 w-4 text-[#15803D]" aria-hidden="true" />
                <p className="text-[11px] font-semibold text-[#111111]">UPI verify</p>
                <p className="text-[10px] leading-tight text-[#666666]">
                  Pay &amp; confirm receipt
                </p>
              </div>
            </div>

            {/* Primary Path: Start Own Group */}
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setStep('create-group');
              }}
              className="group flex w-full items-center justify-between gap-3 rounded-2xl bg-[#111111] p-4 text-left text-white transition-colors hover:bg-[#222222]"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold">Start your own group</p>
                <p className="mt-0.5 text-xs text-[#D4D4D4]">
                  Create a Flat, Trip, Friend Circle, or Dinner ledger in 15 sec
                </p>
              </div>
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white transition-transform group-hover:translate-x-0.5">
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </button>

            {/* Secondary Path: 1-Tap Demo Entry */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#111111]">
                  Or jump into the live demo ({demoRoomName})
                </p>
                <span className="text-[11px] text-[#666666]">1-tap sign in</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {demoMembers.map((member) => {
                  const netPaise = balanceById.get(member.id) ?? 0;
                  const isBusy = enteringMemberId === member.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      disabled={Boolean(enteringMemberId)}
                      onClick={() => void handleDemoTap(member)}
                      className="flex min-h-[54px] items-center gap-2.5 rounded-2xl border border-[#E7E5DF] bg-white px-3 py-2 text-left transition-colors hover:border-[#111111] hover:bg-[#F6F6F3] disabled:opacity-60"
                    >
                      <MemberAvatar
                        name={member.name}
                        avatarUrl={member.avatarUrl}
                        memberId={member.id}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-[#111111]">
                          {isBusy ? 'Entering...' : member.name}
                        </p>
                        <p
                          className={`font-mono-nums truncate text-[11px] ${
                            netPaise > 0
                              ? 'text-[#15803D]'
                              : netPaise < 0
                              ? 'text-[#B91C1C]'
                              : 'text-[#666666]'
                          }`}
                        >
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

              {demoError && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {demoError}
                </p>
              )}

              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] w-full text-center text-xs font-medium text-[#666666] hover:text-[#111111]"
              >
                Just browsing — preview demo read-only
              </button>
            </div>
          </div>
        )}

        {step === 'create-group' && (
          <form onSubmit={handleNextToFriends} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div>
                <p className="text-xs font-medium text-[#666666]">What kind of group?</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {GROUP_TYPE_OPTIONS.map((gt) => (
                    <button
                      key={gt.id}
                      type="button"
                      onClick={() => setGroupType(gt.id)}
                      aria-pressed={groupType === gt.id}
                      className={`min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        groupType === gt.id
                          ? 'bg-[#111111] text-white'
                          : 'bg-[#F6F6F3] text-[#666666] hover:bg-[#ECEAE4] hover:text-[#111111]'
                      }`}
                    >
                      {gt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="onboard-room-name"
                  className="block text-xs font-medium text-[#666666]"
                >
                  Group Name
                </label>
                <input
                  id="onboard-room-name"
                  type="text"
                  autoFocus
                  placeholder={activeTypeOption.placeholder}
                  value={roomName}
                  onChange={(e) => {
                    setFormError(null);
                    setRoomName(e.target.value);
                  }}
                  className="mt-1.5 min-h-[46px] w-full rounded-xl bg-[#F6F6F3] px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#999999] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#111111]"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {activeTypeOption.suggestions.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setRoomName(preset);
                      }}
                      className="rounded-lg bg-[#F6F6F3] px-2.5 py-1 text-[11px] font-medium text-[#555555] hover:bg-[#ECEAE4] hover:text-[#111111]"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Creator's Own Seat */}
              <div className="space-y-3 rounded-2xl bg-[#F6F6F3] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <MemberAvatar
                      name={creatorName || 'You'}
                      avatarUrl={creatorAvatar}
                      size="md"
                      tone="dark"
                    />
                    <div>
                      <p className="text-xs font-semibold text-[#111111]">Your Seat</p>
                      <p className="text-[11px] text-[#666666]">
                        Signed in automatically on this device
                      </p>
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    aria-label="Upload your profile photo"
                    onChange={handleCreatorAvatarChange}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-medium text-[#111111] ring-1 ring-[#E7E5DF] hover:ring-[#111111]/40"
                  >
                    <Camera className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                    <span>{creatorAvatar ? 'Change photo' : 'Photo'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="onboard-your-name"
                      className="block text-[11px] font-medium text-[#666666]"
                    >
                      Your Name
                    </label>
                    <input
                      id="onboard-your-name"
                      type="text"
                      placeholder="e.g., Ananya"
                      value={creatorName}
                      onChange={(e) => {
                        setFormError(null);
                        setCreatorName(e.target.value);
                      }}
                      className="mt-1 min-h-[44px] w-full rounded-xl bg-white px-3 text-xs font-medium text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#111111]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="onboard-your-pin"
                        className="block text-[11px] font-medium text-[#666666]"
                      >
                        Your 4-digit Seat PIN
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setFormError(null);
                          setCreatorPin(generateSeatPin());
                          setShowCreatorPin(true);
                        }}
                        className="text-[11px] font-semibold text-[#111111] underline decoration-[#111111]/30 underline-offset-2 hover:decoration-[#111111]"
                      >
                        Generate
                      </button>
                    </div>
                    <div className="relative mt-1">
                      <input
                        id="onboard-your-pin"
                        type={showCreatorPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={4}
                        placeholder="e.g., 1234"
                        value={creatorPin}
                        onChange={(e) => {
                          setFormError(null);
                          setCreatorPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                        }}
                        className="font-mono-nums min-h-[44px] w-full rounded-xl bg-white pl-3 pr-10 text-xs tracking-widest text-[#111111] placeholder:tracking-normal placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#111111]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCreatorPin((prev) => !prev)}
                        aria-label={showCreatorPin ? 'Hide PIN' : 'Show PIN'}
                        className="absolute right-1.5 top-1/2 inline-flex min-h-[34px] min-w-[34px] -translate-y-1/2 items-center justify-center rounded-lg text-[#666666] hover:text-[#111111]"
                      >
                        {showCreatorPin ? (
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="onboard-your-upi"
                    className="block text-[11px] font-medium text-[#666666]"
                  >
                    Your Receiving UPI ID (optional)
                  </label>
                  <input
                    id="onboard-your-upi"
                    type="text"
                    placeholder="e.g., ananya@okicici (can add later)"
                    value={creatorUpi}
                    onChange={(e) => {
                      setFormError(null);
                      setCreatorUpi(e.target.value);
                    }}
                    className="font-mono-nums mt-1 min-h-[44px] w-full rounded-xl bg-white px-3 text-xs text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#111111]"
                  />
                </div>
              </div>

              {formError && (
                <p
                  role="alert"
                  className="rounded-xl bg-[#FEE2E2]/60 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
                >
                  {formError}
                </p>
              )}
            </div>

            <div className="border-t border-[#E7E5DF] bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="submit"
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#111111] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#262626]"
              >
                <span>Next: Add People</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </form>
        )}

        {step === 'create-members' && (
          <form onSubmit={handleCreateSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#666666]">
                  1 + {friends.length} members ({friends.length + 1}/12)
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleAutoFillFriendPins}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#F6F6F3] px-3 py-1 text-xs font-medium text-[#111111] hover:bg-[#ECEAE4]"
                  >
                    <Wand2 className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                    <span>Shuffle PINs</span>
                  </button>
                  {friends.length < 11 && (
                    <button
                      type="button"
                      onClick={handleAddFriend}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#111111] px-3 py-1 text-xs font-semibold text-white hover:bg-[#262626]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Add person</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-[#E7E5DF] rounded-2xl bg-[#F6F6F3]">
                {/* Locked Creator Summary Row */}
                <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MemberAvatar
                      name={creatorName || 'You'}
                      avatarUrl={creatorAvatar}
                      size="xs"
                      tone="dark"
                    />
                    <span className="truncate text-xs font-semibold text-[#111111]">
                      {creatorName.trim()} (You)
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PIN set</span>
                  </span>
                </div>

                {friends.map((friend, idx) => (
                  <div key={friend.id} className="flex items-start gap-2 p-3.5">
                    <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-12">
                      <input
                        type="text"
                        aria-label={`Person ${idx + 2} name`}
                        placeholder={`Person ${idx + 2} name`}
                        value={friend.name}
                        onChange={(e) => {
                          setFormError(null);
                          const val = e.target.value;
                          setFriends((prev) =>
                            prev.map((item) =>
                              item.id === friend.id ? { ...item, name: val } : item
                            )
                          );
                        }}
                        className="min-h-[42px] w-full rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-1 focus:ring-[#111111] sm:col-span-5"
                      />
                      <input
                        type="text"
                        aria-label={`Person ${idx + 2} UPI ID`}
                        placeholder="UPI ID (optional)"
                        value={friend.upiId}
                        onChange={(e) => {
                          setFormError(null);
                          const val = e.target.value;
                          setFriends((prev) =>
                            prev.map((item) =>
                              item.id === friend.id
                                ? { ...item, upiId: val }
                                : item
                            )
                          );
                        }}
                        className="font-mono-nums min-h-[42px] w-full rounded-xl bg-white px-3 py-1.5 text-xs text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-1 focus:ring-[#111111] sm:col-span-4"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        aria-label={`Person ${idx + 2} 4-digit PIN`}
                        placeholder="4-digit PIN"
                        value={friend.pin}
                        onChange={(e) => {
                          setFormError(null);
                          const val = e.target.value.replace(/\D/g, '').slice(0, 4);
                          setFriends((prev) =>
                            prev.map((item) =>
                              item.id === friend.id ? { ...item, pin: val } : item
                            )
                          );
                        }}
                        className="font-mono-nums min-h-[42px] w-full rounded-xl bg-white px-2.5 py-1.5 text-center text-xs tracking-wider text-[#111111] placeholder:tracking-normal placeholder:text-[#999999] focus:outline-none focus:ring-1 focus:ring-[#111111] sm:col-span-3"
                      />
                    </div>
                    {friends.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFriends((prev) =>
                            prev.filter((item) => item.id !== friend.id)
                          )
                        }
                        aria-label={`Remove person ${idx + 2}`}
                        className="inline-flex min-h-[42px] min-w-[38px] shrink-0 items-center justify-center rounded-xl text-[#666666] hover:text-[#B91C1C]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <p className="text-[11px] leading-relaxed text-[#666666]">
                Each friend gets a 4-digit seat PIN so nobody else can approve receipts or edit bills as them. Right after creating, you can copy their PINs + link for WhatsApp in 1 tap.
              </p>

              {formError && (
                <p
                  role="alert"
                  className="rounded-xl bg-[#FEE2E2]/60 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
                >
                  {formError}
                </p>
              )}
            </div>

            <div className="border-t border-[#E7E5DF] bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-xl bg-[#111111] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-50"
              >
                {submitting ? 'Creating Group...' : 'Create Group'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
