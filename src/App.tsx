import { Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddExpenseSheet } from './components/AddExpenseSheet.tsx';
import { BalanceSummary } from './components/BalanceSummary.tsx';
import { ExpenseFeed } from './components/ExpenseFeed.tsx';
import { GroupSetupChecklist } from './components/GroupSetupChecklist.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import { IdentityBanner } from './components/IdentityBanner.tsx';
import { NudgeModal } from './components/NudgeModal.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import {
  OnboardingModal,
  type OnboardingStartStep,
} from './components/OnboardingModal.tsx';
import { RoomSettingsModal } from './components/RoomSettingsModal.tsx';
import { SeatSwitcherModal } from './components/SeatSwitcherModal.tsx';
import { SettleModal } from './components/SettleModal.tsx';
import {
  hasCompletedOnboarding,
  markOnboardingCompleted,
} from './lib/onboarding.ts';
import {
  createRemoteRoom,
  dispatchRoomAction,
  fetchAllRooms,
  fetchRoomById,
  resetDemoRoomRemote,
  subscribeToRoomSocket,
  verifyMemberPin,
} from './lib/realtimeClient.ts';
import { applyRoomAction } from './lib/roomEngine.ts';
import { createInitialLedgerState, DEMO_ROOM_ID } from './lib/seed.ts';
import {
  calculateMemberBalances,
  getPendingSettlementsForPair,
  simplifyDebts,
} from './lib/simplify.ts';
import {
  loadDeviceIdentity,
  localLedgerAdapter,
  saveDeviceIdentity,
} from './lib/storage.ts';
import { formatWhatsAppSummary } from './lib/upi.ts';
import type {
  Expense,
  ExpenseMode,
  FeeSplitMode,
  GroupType,
  LedgerState,
  LineItem,
  Member,
  Room,
  RoomActionPayload,
  SettlementMethod,
  SplitMethod,
  Transfer,
} from './types/ledger.ts';

function getRoomIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  return params.get('room');
}

function syncRoomIdToUrl(roomId: string): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  window.history.replaceState({}, '', url.toString());
}

export default function App() {
  const [ledger, setLedger] = useState<LedgerState>(() => {
    const base = localLedgerAdapter.loadState();
    const urlRoom = getRoomIdFromUrl();
    if (urlRoom && base.rooms.some((r) => r.id === urlRoom)) {
      return { ...base, activeRoomId: urlRoom };
    }
    return base;
  });

  const [deviceIdentity, setDeviceIdentity] = useState(() =>
    loadDeviceIdentity()
  );
  const [pinCache, setPinCache] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [settleModalState, setSettleModalState] = useState<{
    transfer: Transfer;
    mode: 'pay' | 'receive';
  } | null>(null);
  const [nudgingTransfer, setNudgingTransfer] = useState<Transfer | null>(null);
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [seatSwitcherOpen, setSeatSwitcherOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] =
    useState<OnboardingStartStep | null>(() => {
      if (typeof window === 'undefined') return null;
      const hasUrlRoom = Boolean(getRoomIdFromUrl());
      const hasClaimedAny =
        Object.keys(loadDeviceIdentity().claimedMemberByRoom).length > 0;
      if (!hasUrlRoom && !hasClaimedAny && !hasCompletedOnboarding()) {
        return 'welcome';
      }
      return null;
    });
  const [createdPinsByRoom, setCreatedPinsByRoom] = useState<
    Record<string, Record<string, string>>
  >({});
  const [dismissedChecklistRooms, setDismissedChecklistRooms] = useState<
    Record<string, boolean>
  >({});
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const updateDeviceIdentity = useCallback(
    (
      updater: (prev: ReturnType<typeof loadDeviceIdentity>) => ReturnType<
        typeof loadDeviceIdentity
      >
    ) => {
      setDeviceIdentity((prev) => {
        const next = updater(prev);
        saveDeviceIdentity(next);
        return next;
      });
    },
    []
  );

  const mergeServerRoom = useCallback((serverRoom: Room) => {
    setLedger((prev) => {
      const exists = prev.rooms.some((r) => r.id === serverRoom.id);
      const nextRooms = exists
        ? prev.rooms.map((r) => (r.id === serverRoom.id ? serverRoom : r))
        : [serverRoom, ...prev.rooms];
      const next: LedgerState = {
        ...prev,
        rooms: nextRooms,
      };
      localLedgerAdapter.saveState(next);
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      const urlRoomId = getRoomIdFromUrl();
      const [remoteRooms, requestedRoom] = await Promise.all([
        fetchAllRooms(),
        urlRoomId ? fetchRoomById(urlRoomId) : Promise.resolve(null),
      ]);
      if (cancelled) return;

      if (remoteRooms && remoteRooms.length > 0) {
        setLedger((prev) => {
          let rooms = remoteRooms;
          if (requestedRoom && !rooms.some((r) => r.id === requestedRoom.id)) {
            rooms = [requestedRoom, ...rooms];
          }
          const targetId =
            urlRoomId && rooms.some((r) => r.id === urlRoomId)
              ? urlRoomId
              : rooms.some((r) => r.id === prev.activeRoomId)
              ? prev.activeRoomId
              : rooms[0].id;

          const next: LedgerState = {
            ...prev,
            rooms,
            activeRoomId: targetId,
          };
          localLedgerAdapter.saveState(next);
          return next;
        });
      }
    };

    void hydrate();

    const unsubLocal = localLedgerAdapter.subscribe((nextState) => {
      setLedger(nextState);
    });

    return () => {
      cancelled = true;
      unsubLocal();
    };
  }, []);

  const activeRoom = useMemo(() => {
    return (
      ledger.rooms.find((r) => r.id === ledger.activeRoomId) ?? ledger.rooms[0]
    );
  }, [ledger.rooms, ledger.activeRoomId]);

  useEffect(() => {
    if (!activeRoom?.id) return;
    return subscribeToRoomSocket(activeRoom.id, (updatedRoom) => {
      mergeServerRoom(updatedRoom);
    });
  }, [activeRoom?.id, mergeServerRoom]);

  const claimedMemberId = useMemo(() => {
    const claimed = deviceIdentity.claimedMemberByRoom[activeRoom.id];
    const token = claimed
      ? deviceIdentity.seatTokensByRoom[activeRoom.id]?.[claimed]
      : undefined;
    if (
      claimed &&
      token &&
      activeRoom.members.some((m) => m.id === claimed)
    ) {
      return claimed;
    }
    return null;
  }, [deviceIdentity, activeRoom]);

  const viewerId = useMemo(() => {
    const saved = ledger.viewerByRoom[activeRoom.id];
    if (saved && activeRoom.members.some((m) => m.id === saved)) {
      return saved;
    }
    if (claimedMemberId) return claimedMemberId;
    return activeRoom.members[0]?.id ?? '';
  }, [ledger.viewerByRoom, activeRoom, claimedMemberId]);

  const isPreviewOnly = !claimedMemberId || viewerId !== claimedMemberId;

  const balances = useMemo(
    () =>
      calculateMemberBalances(
        activeRoom.members,
        activeRoom.expenses,
        activeRoom.settlements
      ),
    [activeRoom.members, activeRoom.expenses, activeRoom.settlements]
  );

  const transfers = useMemo(() => simplifyDebts(balances), [balances]);

  const totalGroupSpendPaise = useMemo(
    () => activeRoom.expenses.reduce((sum, e) => sum + e.totalPaise, 0),
    [activeRoom.expenses]
  );

  const runAction = async (
    action: RoomActionPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    setActionError(null);
    const seatKey = `${activeRoom.id}:${action.actorId}`;
    const cachedPin = pinCache[seatKey];
    const seatToken =
      deviceIdentity.seatTokensByRoom[activeRoom.id]?.[action.actorId];

    const payloadWithAuth: RoomActionPayload = {
      ...action,
      seatToken: action.seatToken ?? seatToken,
      ...('pin' in action ? { pin: action.pin ?? cachedPin } : {}),
    } as RoomActionPayload;

    const remoteRes = await dispatchRoomAction(activeRoom.id, payloadWithAuth);
    if (remoteRes.ok) {
      mergeServerRoom(remoteRes.room);
      return { ok: true };
    }

    if (remoteRes.status === 401 && remoteRes.code === 'PIN_REQUIRED') {
      updateDeviceIdentity((prev) => {
        const nextClaimed = { ...prev.claimedMemberByRoom };
        delete nextClaimed[activeRoom.id];
        const nextRoomTokens = {
          ...(prev.seatTokensByRoom[activeRoom.id] ?? {}),
        };
        delete nextRoomTokens[action.actorId];
        return {
          claimedMemberByRoom: nextClaimed,
          seatTokensByRoom: {
            ...prev.seatTokensByRoom,
            [activeRoom.id]: nextRoomTokens,
          },
        };
      });
    }

    if (remoteRes.status === 0) {
      const localRes = applyRoomAction(activeRoom, payloadWithAuth);
      if (localRes.ok) {
        mergeServerRoom(localRes.room);
        return { ok: true };
      }
      setActionError(localRes.error);
      return { ok: false, error: localRes.error };
    }

    setActionError(remoteRes.error);
    return { ok: false, error: remoteRes.error };
  };

  const handleChangeViewer = (nextMemberId: string) => {
    setActionError(null);
    setLedger((prev) => {
      const next: LedgerState = {
        ...prev,
        viewerByRoom: {
          ...prev.viewerByRoom,
          [activeRoom.id]: nextMemberId,
        },
      };
      localLedgerAdapter.saveState(next);
      return next;
    });
  };

  const handleClaimMember = async (
    memberId: string,
    pin: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const member = activeRoom.members.find((m) => m.id === memberId);
    if (!member) return { ok: false, error: 'Member not found.' };

    const check = await verifyMemberPin(activeRoom.id, memberId, pin);
    if (!check.valid || !check.seatToken) {
      return { ok: false, error: check.error ?? 'Incorrect 4-digit PIN.' };
    }

    setPinCache((prev) => ({
      ...prev,
      [`${activeRoom.id}:${memberId}`]: pin,
    }));

    updateDeviceIdentity((prev) => ({
      claimedMemberByRoom: {
        ...prev.claimedMemberByRoom,
        [activeRoom.id]: memberId,
      },
      seatTokensByRoom: {
        ...prev.seatTokensByRoom,
        [activeRoom.id]: {
          ...(prev.seatTokensByRoom[activeRoom.id] ?? {}),
          [memberId]: check.seatToken!,
        },
      },
    }));

    handleChangeViewer(memberId);
    markOnboardingCompleted();
    setOnboardingStep(null);
    setActionError(null);
    return { ok: true };
  };

  const handleSaveExpense = async (data: {
    id?: string;
    title: string;
    mode: ExpenseMode;
    splitMethod?: SplitMethod;
    totalPaise: number;
    paidBy: string;
    sharedBy: string[];
    customSplitsPaise?: Record<string, number>;
    splitWeights?: Record<string, number>;
    lineItems?: LineItem[];
    feePaise?: number;
    feeSplitMode?: FeeSplitMode;
  }) => {
    if (!claimedMemberId) return;
    const res = await runAction({
      type: 'expense:upsert',
      actorId: claimedMemberId,
      expense: data,
    });
    if (res.ok) {
      setEditingExpense(null);
      setExpenseSheetOpen(false);
    }
  };

  const handleDeleteExpense = async (expense: Expense) => {
    if (!claimedMemberId) return;
    await runAction({
      type: 'expense:delete',
      actorId: claimedMemberId,
      expenseId: expense.id,
    });
  };

  const handleUpdateMemberUpi = async (memberId: string, upiId: string) => {
    if (!claimedMemberId) return;
    await runAction({
      type: 'member:update_upi',
      actorId: claimedMemberId,
      memberId,
      upiId,
    });
  };

  const handleUpdateMemberAvatar = async (
    memberId: string,
    avatarUrl?: string
  ) => {
    if (!claimedMemberId) return;
    await runAction({
      type: 'member:update_avatar',
      actorId: claimedMemberId,
      memberId,
      avatarUrl,
    });
  };

  const handleSubmitSettleModal = async (payload: {
    amountPaise: number;
    method: SettlementMethod;
    referenceNote?: string;
  }) => {
    if (!settleModalState || !claimedMemberId) return;
    const { transfer, mode } = settleModalState;
    const res = await runAction(
      mode === 'receive'
        ? {
            type: 'settlement:direct_receive',
            actorId: claimedMemberId,
            fromMemberId: transfer.fromMemberId,
            toMemberId: transfer.toMemberId,
            amountPaise: payload.amountPaise,
            method: payload.method,
            referenceNote: payload.referenceNote,
          }
        : {
            type: 'settlement:initiate',
            actorId: claimedMemberId,
            fromMemberId: transfer.fromMemberId,
            toMemberId: transfer.toMemberId,
            amountPaise: payload.amountPaise,
            method: payload.method,
            referenceNote: payload.referenceNote,
          }
    );
    if (res.ok) {
      setSettleModalState(null);
    }
  };

  const handleRecordNudge = async () => {
    if (!nudgingTransfer || !claimedMemberId) return;
    await runAction({
      type: 'settlement:nudge',
      actorId: claimedMemberId,
      fromMemberId: nudgingTransfer.fromMemberId,
      toMemberId: nudgingTransfer.toMemberId,
      amountPaise: nudgingTransfer.amountPaise,
    });
  };

  const handleConfirmPending = async (settlementId: string) => {
    if (!claimedMemberId) return;
    await runAction({
      type: 'settlement:confirm',
      actorId: claimedMemberId,
      settlementId,
    });
  };

  const handleRejectPending = async (
    settlementId: string,
    reason?: string
  ) => {
    if (!claimedMemberId) return;
    await runAction({
      type: 'settlement:reject',
      actorId: claimedMemberId,
      settlementId,
      reason,
    });
  };

  const handleCopyWhatsApp = async () => {
    const summaryText = formatWhatsAppSummary(activeRoom, transfers);
    try {
      await navigator.clipboard.writeText(summaryText);
    } catch {
      // Clipboard fallback ignored
    }
    setCopiedWhatsApp(true);
    window.setTimeout(() => setCopiedWhatsApp(false), 2200);
  };

  const handleShareLink = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', activeRoom.id);
    const shareUrl = url.toString();
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Clipboard fallback ignored
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2200);
  };

  const handleUpdateRoom = async (updated: {
    name: string;
    groupType: GroupType;
    members: Member[];
    newMemberPins?: Record<string, string>;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!claimedMemberId) {
      return { ok: false, error: 'Unlock your seat first to edit group settings.' };
    }
    const res = await runAction({
      type: 'room:update',
      actorId: claimedMemberId,
      name: updated.name,
      groupType: updated.groupType,
      members: updated.members,
      newMemberPins: updated.newMemberPins,
    });
    if (res.ok) {
      setRoomSettingsOpen(false);
    }
    return res;
  };

  const handleCreateRoom = async (created: {
    name: string;
    groupType: GroupType;
    members: Array<{
      id: string;
      name: string;
      upiId?: string;
      avatarUrl?: string;
      pin: string;
    }>;
  }): Promise<{ ok: boolean; error?: string }> => {
    const remote = await createRemoteRoom(created);
    if (!remote.ok) {
      return { ok: false, error: remote.error };
    }

    const newRoom = remote.room;
    const creatorId = remote.creatorMemberId;
    const creatorPin =
      created.members.find((m) => m.id === creatorId)?.pin ?? '';

    if (creatorPin) {
      setPinCache((prev) => ({
        ...prev,
        [`${newRoom.id}:${creatorId}`]: creatorPin,
      }));
    }

    const roomPinMap: Record<string, string> = {};
    for (const m of created.members) {
      roomPinMap[m.id] = m.pin;
    }
    setCreatedPinsByRoom((prev) => ({
      ...prev,
      [newRoom.id]: roomPinMap,
    }));

    updateDeviceIdentity((prev) => ({
      claimedMemberByRoom: {
        ...prev.claimedMemberByRoom,
        [newRoom.id]: creatorId,
      },
      seatTokensByRoom: {
        ...prev.seatTokensByRoom,
        [newRoom.id]: {
          [creatorId]: remote.seatToken,
        },
      },
    }));

    setLedger((prev) => {
      const next: LedgerState = {
        rooms: [newRoom, ...prev.rooms.filter((r) => r.id !== newRoom.id)],
        activeRoomId: newRoom.id,
        viewerByRoom: {
          ...prev.viewerByRoom,
          [newRoom.id]: creatorId,
        },
      };
      localLedgerAdapter.saveState(next);
      return next;
    });
    markOnboardingCompleted();
    syncRoomIdToUrl(newRoom.id);
    setRoomSettingsOpen(false);
    setOnboardingStep(null);
    return { ok: true };
  };

  const handleSelectRoom = async (roomId: string) => {
    syncRoomIdToUrl(roomId);
    const remote = await fetchRoomById(roomId);
    setLedger((prev) => {
      const rooms = remote
        ? prev.rooms.map((r) => (r.id === remote.id ? remote : r))
        : prev.rooms;
      const next: LedgerState = {
        ...prev,
        rooms,
        activeRoomId: roomId,
      };
      localLedgerAdapter.saveState(next);
      return next;
    });
  };

  const handleSetMemberPin = async (payload: {
    memberId: string;
    currentPin?: string;
    newPin: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const seatToken =
      deviceIdentity.seatTokensByRoom[activeRoom.id]?.[payload.memberId];
    const res = await dispatchRoomAction(activeRoom.id, {
      type: 'member:set_pin',
      actorId: payload.memberId,
      currentPin: payload.currentPin,
      seatToken,
      memberId: payload.memberId,
      newPin: payload.newPin,
    });
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    const seatKey = `${activeRoom.id}:${payload.memberId}`;
    setPinCache((prev) => ({
      ...prev,
      [seatKey]: payload.newPin,
    }));
    mergeServerRoom(res.room);
    return { ok: true };
  };

  const handleResetDemo = async () => {
    const resetRoom = await resetDemoRoomRemote();
    const fresh = createInitialLedgerState();
    if (resetRoom) {
      fresh.rooms = [resetRoom];
    }
    updateDeviceIdentity((prev) => {
      const nextClaimed = { ...prev.claimedMemberByRoom };
      delete nextClaimed[fresh.activeRoomId];
      const nextTokens = { ...prev.seatTokensByRoom };
      delete nextTokens[fresh.activeRoomId];
      return {
        claimedMemberByRoom: nextClaimed,
        seatTokensByRoom: nextTokens,
      };
    });
    setPinCache({});
    localLedgerAdapter.saveState(fresh);
    setLedger(fresh);
    syncRoomIdToUrl(fresh.activeRoomId);
    setRoomSettingsOpen(false);
  };

  const settleFromMember = settleModalState
    ? activeRoom.members.find(
        (m) => m.id === settleModalState.transfer.fromMemberId
      )
    : undefined;
  const settleToMember = settleModalState
    ? activeRoom.members.find(
        (m) => m.id === settleModalState.transfer.toMemberId
      )
    : undefined;

  const settleMaxAllowablePaise = useMemo(() => {
    if (!settleModalState) return 0;
    const { totalPendingPaise } = getPendingSettlementsForPair(
      activeRoom.settlements,
      settleModalState.transfer.fromMemberId,
      settleModalState.transfer.toMemberId
    );
    return Math.max(0, settleModalState.transfer.amountPaise - totalPendingPaise);
  }, [settleModalState, activeRoom.settlements]);

  const nudgeFromMember = nudgingTransfer
    ? activeRoom.members.find((m) => m.id === nudgingTransfer.fromMemberId)
    : undefined;
  const nudgeToMember = nudgingTransfer
    ? activeRoom.members.find((m) => m.id === nudgingTransfer.toMemberId)
    : undefined;

  const isAnyModalOpen =
    expenseSheetOpen ||
    Boolean(settleModalState) ||
    Boolean(nudgingTransfer) ||
    roomSettingsOpen ||
    seatSwitcherOpen ||
    Boolean(onboardingStep);

  useEffect(() => {
    if (!isAnyModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpenseSheetOpen(false);
        setEditingExpense(null);
        setSettleModalState(null);
        setNudgingTransfer(null);
        setRoomSettingsOpen(false);
        setSeatSwitcherOpen(false);
        if (onboardingStep) {
          markOnboardingCompleted();
          setOnboardingStep(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAnyModalOpen, onboardingStep]);

  const claimedMemberObj = claimedMemberId
    ? activeRoom.members.find((m) => m.id === claimedMemberId)
    : undefined;

  const handlePrimaryCtaClick = () => {
    if (!claimedMemberId) {
      setSeatSwitcherOpen(true);
      return;
    }
    if (isPreviewOnly) {
      handleChangeViewer(claimedMemberId);
    }
    setEditingExpense(null);
    setExpenseSheetOpen(true);
  };

  const addExpenseLabel = !claimedMemberId
    ? 'Unlock seat to add expenses'
    : isPreviewOnly && claimedMemberObj
    ? `Switch to ${claimedMemberObj.name} & Add Expense`
    : 'Add Expense';

  const demoRoom = useMemo(
    () => ledger.rooms.find((r) => r.id === DEMO_ROOM_ID) ?? activeRoom,
    [ledger.rooms, activeRoom]
  );
  const demoBalances = useMemo(
    () =>
      calculateMemberBalances(
        demoRoom.members,
        demoRoom.expenses,
        demoRoom.settlements
      ),
    [demoRoom.members, demoRoom.expenses, demoRoom.settlements]
  );

  const showSetupChecklist = Boolean(
    claimedMemberObj &&
      !isPreviewOnly &&
      activeRoom.expenses.length === 0 &&
      !dismissedChecklistRooms[activeRoom.id]
  );

  return (
    <div className="min-h-screen bg-[#F6F6F3] text-[#111111]">
      <div
        aria-hidden={isAnyModalOpen || undefined}
        inert={isAnyModalOpen || undefined}
        className="flex min-h-screen flex-col"
      >
        <HeaderBar
          roomName={activeRoom.name}
          members={activeRoom.members}
          viewerId={viewerId}
          claimedMemberId={claimedMemberId}
          copiedLink={copiedLink}
          onOpenSeatSwitcher={() => setSeatSwitcherOpen(true)}
          onShareLink={handleShareLink}
          onOpenRoomSettings={() => setRoomSettingsOpen(true)}
        />

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-24 pt-5 sm:px-6 lg:pb-12">
          <div className="space-y-4">
            <OfflineIndicator />

            {actionError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-2xl bg-[#FEE2E2]/70 px-4 py-3 text-xs font-medium text-[#B91C1C]"
              >
                <span>{actionError}</span>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="shrink-0 underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Left Rail on Desktop / Top Section on Mobile */}
              <div className="space-y-4 lg:sticky lg:top-[72px] lg:col-span-5">
                <IdentityBanner
                  roomId={activeRoom.id}
                  roomName={activeRoom.name}
                  groupType={activeRoom.groupType}
                  members={activeRoom.members}
                  balances={balances}
                  totalGroupSpendPaise={totalGroupSpendPaise}
                  viewerId={viewerId}
                  claimedMemberId={claimedMemberId}
                  onClaimMember={handleClaimMember}
                  onSwitchBackToClaimed={() => {
                    if (claimedMemberId) handleChangeViewer(claimedMemberId);
                  }}
                  onStartNewGroup={() => setOnboardingStep('create-group')}
                />

                {showSetupChecklist && claimedMemberObj && (
                  <GroupSetupChecklist
                    roomId={activeRoom.id}
                    roomName={activeRoom.name}
                    claimedMember={claimedMemberObj}
                    allMembers={activeRoom.members}
                    createdPins={createdPinsByRoom[activeRoom.id]}
                    onAddExpense={() => {
                      setEditingExpense(null);
                      setExpenseSheetOpen(true);
                    }}
                    onOpenSeatSwitcher={() => setSeatSwitcherOpen(true)}
                    onDismiss={() =>
                      setDismissedChecklistRooms((prev) => ({
                        ...prev,
                        [activeRoom.id]: true,
                      }))
                    }
                  />
                )}

                <BalanceSummary
                  members={activeRoom.members}
                  viewerId={viewerId}
                  isPreviewOnly={isPreviewOnly}
                  balances={balances}
                  transfers={transfers}
                  settlements={activeRoom.settlements}
                  totalGroupSpendPaise={totalGroupSpendPaise}
                  onOpenPayModal={(transfer) =>
                    setSettleModalState({ transfer, mode: 'pay' })
                  }
                  onOpenReceiveModal={(transfer) =>
                    setSettleModalState({ transfer, mode: 'receive' })
                  }
                  onOpenNudgeModal={(transfer) => setNudgingTransfer(transfer)}
                  onConfirmPending={handleConfirmPending}
                  onRejectPending={handleRejectPending}
                  onUpdateMemberUpi={handleUpdateMemberUpi}
                  onCopyWhatsApp={handleCopyWhatsApp}
                  copiedWhatsApp={copiedWhatsApp}
                />

                {/* Desktop Primary CTA inside Left Rail */}
                <div className="hidden lg:block">
                  <button
                    type="button"
                    onClick={handlePrimaryCtaClick}
                    className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold transition-colors active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
                      isPreviewOnly
                        ? 'border border-[#111111] bg-white text-[#111111] hover:bg-[#111111] hover:text-white'
                        : 'bg-[#111111] text-white hover:bg-[#262626]'
                    }`}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{addExpenseLabel}</span>
                  </button>
                </div>
              </div>

              {/* Right Column on Desktop / Feed below on Mobile */}
              <div className="lg:col-span-7">
                <ExpenseFeed
                  members={activeRoom.members}
                  expenses={activeRoom.expenses}
                  settlements={activeRoom.settlements}
                  auditLogs={activeRoom.auditLogs}
                  viewerId={viewerId}
                  isPreviewOnly={isPreviewOnly}
                  onEditExpense={(expense) => {
                    setEditingExpense(expense);
                    setExpenseSheetOpen(true);
                  }}
                  onDeleteExpense={handleDeleteExpense}
                />
              </div>
            </div>
          </div>
        </main>

        {/* Mobile Bottom Thumb-Zone Primary CTA */}
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#E7E5DF] bg-[#F6F6F3]/95 px-4 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={handlePrimaryCtaClick}
            className={`mx-auto flex min-h-[46px] w-full max-w-[480px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
              isPreviewOnly
                ? 'border border-[#111111] bg-white text-[#111111] hover:bg-[#111111] hover:text-white'
                : 'bg-[#111111] text-white hover:bg-[#262626]'
            }`}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{addExpenseLabel}</span>
          </button>
        </div>
      </div>

      {expenseSheetOpen && (
        <AddExpenseSheet
          members={activeRoom.members}
          viewerId={claimedMemberId ?? viewerId}
          editingExpense={editingExpense}
          onClose={() => {
            setExpenseSheetOpen(false);
            setEditingExpense(null);
          }}
          onSave={handleSaveExpense}
        />
      )}

      {settleModalState &&
        settleFromMember &&
        settleToMember &&
        settleMaxAllowablePaise > 0 && (
          <SettleModal
            mode={settleModalState.mode}
            roomName={activeRoom.name}
            transfer={settleModalState.transfer}
            maxAllowablePaise={settleMaxAllowablePaise}
            fromMember={settleFromMember}
            toMember={settleToMember}
            onClose={() => setSettleModalState(null)}
            onUpdateMemberUpi={handleUpdateMemberUpi}
            onSubmitSettlement={handleSubmitSettleModal}
          />
        )}

      {nudgingTransfer && nudgeFromMember && nudgeToMember && (
        <NudgeModal
          roomId={activeRoom.id}
          roomName={activeRoom.name}
          fromMember={nudgeFromMember}
          toMember={nudgeToMember}
          amountPaise={nudgingTransfer.amountPaise}
          onClose={() => setNudgingTransfer(null)}
          onUpdateMemberUpi={handleUpdateMemberUpi}
          onRecordNudge={handleRecordNudge}
        />
      )}

      {seatSwitcherOpen && (
        <SeatSwitcherModal
          roomId={activeRoom.id}
          roomName={activeRoom.name}
          members={activeRoom.members}
          balances={balances}
          viewerId={viewerId}
          claimedMemberId={claimedMemberId}
          onClose={() => setSeatSwitcherOpen(false)}
          onSelectPreview={handleChangeViewer}
          onClaimMember={handleClaimMember}
          onUpdateOwnUpi={handleUpdateMemberUpi}
          onUpdateOwnAvatar={handleUpdateMemberAvatar}
        />
      )}

      {roomSettingsOpen && (
        <RoomSettingsModal
          rooms={ledger.rooms}
          activeRoom={activeRoom}
          claimedMemberId={claimedMemberId}
          copiedLink={copiedLink}
          onClose={() => setRoomSettingsOpen(false)}
          onSelectRoom={handleSelectRoom}
          onShareLink={handleShareLink}
          onUpdateRoom={handleUpdateRoom}
          onCreateRoom={handleCreateRoom}
          onSetMemberPin={handleSetMemberPin}
          onResetDemo={handleResetDemo}
        />
      )}

      {onboardingStep && (
        <OnboardingModal
          initialStep={onboardingStep}
          demoRoomName={demoRoom.name}
          demoMembers={demoRoom.members}
          demoBalances={demoBalances}
          onClose={() => {
            markOnboardingCompleted();
            setOnboardingStep(null);
          }}
          onQuickEnterDemo={handleClaimMember}
          onCreateRoom={handleCreateRoom}
        />
      )}
    </div>
  );
}
