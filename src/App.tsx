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
  fetchRoomById,
  subscribeToRoomSocket,
  verifyMemberPin,
} from './lib/realtimeClient.ts';
import { DEMO_INVITE_KEY, DEMO_ROOM_ID } from './lib/seed.ts';
import {
  calculateMemberBalances,
  getPendingSettlementsForPair,
  simplifyDebts,
} from './lib/simplify.ts';
import {
  loadDeviceIdentity,
  localLedgerAdapter,
  saveDeviceIdentity,
  type DeviceIdentityStore,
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

function getInviteKeyFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  return params.get('key');
}

function syncRoomIdToUrl(roomId: string, inviteKey?: string): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  if (inviteKey) {
    url.searchParams.set('key', inviteKey);
  } else {
    url.searchParams.delete('key');
  }
  window.history.replaceState({}, '', url.toString());
}

function accessForRoom(
  roomId: string,
  identity: DeviceIdentityStore,
  urlRoomId?: string | null,
  urlKey?: string | null
): { inviteKey?: string; seatToken?: string } {
  const claimed = identity.claimedMemberByRoom[roomId];
  const seatToken = claimed
    ? identity.seatTokensByRoom[roomId]?.[claimed]
    : undefined;
  const inviteKey =
    identity.inviteKeysByRoom[roomId] ??
    (urlRoomId === roomId && urlKey ? urlKey : undefined) ??
    (roomId === DEMO_ROOM_ID ? DEMO_INVITE_KEY : undefined);
  return { inviteKey, seatToken };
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
  const [backendOffline, setBackendOffline] = useState(false);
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
      const urlKey = getInviteKeyFromUrl();
      let identity = loadDeviceIdentity();
      let identityChanged = false;

      if (urlRoomId && urlKey && identity.inviteKeysByRoom[urlRoomId] !== urlKey) {
        identity = {
          ...identity,
          inviteKeysByRoom: {
            ...identity.inviteKeysByRoom,
            [urlRoomId]: urlKey,
          },
        };
        identityChanged = true;
        saveDeviceIdentity(identity);
        if (!cancelled) setDeviceIdentity(identity);
      }

      const local = localLedgerAdapter.loadState();
      const roomIds = new Set(local.rooms.map((room) => room.id));
      if (urlRoomId) roomIds.add(urlRoomId);
      roomIds.add(DEMO_ROOM_ID);

      const results = await Promise.all(
        Array.from(roomIds).map(async (roomId) => ({
          roomId,
          result: await fetchRoomById(
            roomId,
            accessForRoom(roomId, identity, urlRoomId, urlKey)
          ),
        }))
      );
      if (cancelled) return;

      const fetchedRooms: Room[] = [];
      const nextInviteKeys = { ...identity.inviteKeysByRoom };
      let firstError: string | null = null;
      let anySuccess = false;

      for (const { roomId, result } of results) {
        if (result.ok) {
          anySuccess = true;
          fetchedRooms.push(result.room);
          if (
            result.inviteKey &&
            nextInviteKeys[roomId] !== result.inviteKey
          ) {
            nextInviteKeys[roomId] = result.inviteKey;
            identityChanged = true;
          }
        } else if (roomId === urlRoomId && result.status !== 404) {
          firstError = result.error;
        }
      }

      setBackendOffline(!anySuccess);
      if (firstError) setActionError(firstError);

      if (identityChanged) {
        const nextIdentity: DeviceIdentityStore = {
          ...identity,
          inviteKeysByRoom: nextInviteKeys,
        };
        saveDeviceIdentity(nextIdentity);
        if (!cancelled) setDeviceIdentity(nextIdentity);
      }

      if (fetchedRooms.length === 0) return;

      setLedger((prev) => {
        const byId = new Map(prev.rooms.map((room) => [room.id, room]));
        for (const room of fetchedRooms) byId.set(room.id, room);
        const rooms = Array.from(byId.values());
        const targetId =
          urlRoomId && byId.has(urlRoomId)
            ? urlRoomId
            : byId.has(prev.activeRoomId)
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
  const isDemoRoom = activeRoom.id === DEMO_ROOM_ID;

  const activeInviteKey =
    deviceIdentity.inviteKeysByRoom[activeRoom.id] ??
    (isDemoRoom ? DEMO_INVITE_KEY : undefined);
  const activeSeatToken = claimedMemberId
    ? deviceIdentity.seatTokensByRoom[activeRoom.id]?.[claimedMemberId]
    : undefined;

  useEffect(() => {
    if (!activeRoom?.id) return;
    return subscribeToRoomSocket(
      activeRoom.id,
      { inviteKey: activeInviteKey, seatToken: activeSeatToken },
      (updatedRoom) => {
        mergeServerRoom(updatedRoom);
      }
    );
  }, [
    activeRoom?.id,
    activeInviteKey,
    activeSeatToken,
    mergeServerRoom,
  ]);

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
      ...(action.type !== 'member:set_pin' && cachedPin
        ? { pin: cachedPin }
        : {}),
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
          ...prev,
          claimedMemberByRoom: nextClaimed,
          seatTokensByRoom: {
            ...prev.seatTokensByRoom,
            [activeRoom.id]: nextRoomTokens,
          },
        };
      });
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
    if (!activeInviteKey) {
      return {
        ok: false,
        error:
          'Open the group invite link first so this device can verify your seat.',
      };
    }

    const check = await verifyMemberPin(
      activeRoom.id,
      memberId,
      pin,
      activeInviteKey
    );
    if (!check.valid || !check.seatToken) {
      return { ok: false, error: check.error ?? 'Incorrect 4-digit PIN.' };
    }

    setPinCache((prev) => ({
      ...prev,
      [`${activeRoom.id}:${memberId}`]: pin,
    }));

    updateDeviceIdentity((prev) => ({
      ...prev,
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
    if (memberId !== claimedMemberId) {
      setActionError(
        'You can only change your own UPI ID. Ask the other person to update theirs from their seat.'
      );
      return;
    }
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
      setCopiedWhatsApp(true);
      window.setTimeout(() => setCopiedWhatsApp(false), 2200);
    } catch {
      setActionError(
        'Could not copy the summary. Your browser may block clipboard access here.'
      );
    }
  };

  const handleShareLink = async () => {
    if (!activeInviteKey) {
      setActionError(
        'Invite link is unavailable. Reconnect and reopen the group, then try again.'
      );
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('room', activeRoom.id);
    url.searchParams.set('key', activeInviteKey);
    const shareUrl = url.toString();
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setActionError('Could not copy the link. Select and copy it manually.');
    }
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
    const ownerId = activeRoom.ownerId ?? activeRoom.members[0]?.id;
    if (ownerId !== claimedMemberId) {
      return {
        ok: false,
        error: 'Only the group owner can change group settings or members.',
      };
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
      ...prev,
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
      inviteKeysByRoom: {
        ...prev.inviteKeysByRoom,
        [newRoom.id]: remote.inviteKey,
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
    syncRoomIdToUrl(newRoom.id, remote.inviteKey);
    setRoomSettingsOpen(false);
    setOnboardingStep(null);
    return { ok: true };
  };

  const handleSelectRoom = async (roomId: string) => {
    const res = await fetchRoomById(
      roomId,
      accessForRoom(roomId, deviceIdentity)
    );
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    const remote = res.room;
    if (res.inviteKey) {
      updateDeviceIdentity((prev) => ({
        ...prev,
        inviteKeysByRoom: {
          ...prev.inviteKeysByRoom,
          [roomId]: res.inviteKey!,
        },
      }));
    }
    syncRoomIdToUrl(
      roomId,
      deviceIdentity.inviteKeysByRoom[roomId] ??
        res.inviteKey ??
        (roomId === DEMO_ROOM_ID ? DEMO_INVITE_KEY : undefined)
    );
    setLedger((prev) => {
      const rooms = prev.rooms.map((r) => (r.id === remote.id ? remote : r));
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
    if (isDemoRoom) {
      setOnboardingStep('create-group');
      return;
    }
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

  const addExpenseLabel = isDemoRoom
    ? 'Read-only demo — start your own group'
    : !claimedMemberId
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
    !isDemoRoom &&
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

            {backendOffline && (
              <div
                role="status"
                className="rounded-xl border border-[#B45309]/30 bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E]"
              >
                Can’t reach the Hisaab server. You can browse the last synced
                group, but changes need a connection.
              </div>
            )}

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
