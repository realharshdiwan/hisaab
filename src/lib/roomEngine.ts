import { isValidAvatarUrl } from './avatar.ts';
import { formatINR } from './money.ts';
import {
  calculateMemberBalances,
  getPendingSettlementsForPair,
  simplifyDebts,
} from './simplify.ts';
import { isValidUpiId } from './upi.ts';
import type {
  AuditLog,
  Expense,
  FeeSplitMode,
  LineItem,
  Member,
  Room,
  RoomActionPayload,
  Settlement,
} from '../types/ledger.ts';

export interface EngineResult {
  ok: true;
  room: Room;
}

export interface EngineError {
  ok: false;
  status: number;
  error: string;
}

const MAX_AUDIT_LOGS = 500;
const MAX_TITLE_LENGTH = 100;
const MAX_MEMBER_NAME_LENGTH = 40;
const MAX_ROOM_NAME_LENGTH = 60;
const MAX_LINE_ITEMS = 50;

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function appendLog(room: Room, log: AuditLog): AuditLog[] {
  return [log, ...room.auditLogs].slice(0, MAX_AUDIT_LOGS);
}

function ownerIdOf(room: Room): string | undefined {
  return room.ownerId ?? room.members[0]?.id;
}

function isOwner(room: Room, actorId: string): boolean {
  return ownerIdOf(room) === actorId;
}

function canManageExpense(
  room: Room,
  actorId: string,
  expense: Expense
): boolean {
  return isOwner(room, actorId) || expense.createdBy === actorId;
}

export function applyRoomAction(
  room: Room,
  action: RoomActionPayload,
  nowIso: string = new Date().toISOString()
): EngineResult | EngineError {
  const actor = room.members.find((m) => m.id === action.actorId);
  if (!actor) {
    return {
      ok: false,
      status: 403,
      error: 'Select and unlock your member seat before making changes.',
    };
  }

  switch (action.type) {
    case 'expense:upsert': {
      const data = action.expense;
      const cleanTitle = data.title.trim();
      if (!cleanTitle) {
        return { ok: false, status: 400, error: 'Expense title is required.' };
      }
      if (cleanTitle.length > MAX_TITLE_LENGTH) {
        return {
          ok: false,
          status: 400,
          error: `Expense title must be ${MAX_TITLE_LENGTH} characters or fewer.`,
        };
      }
      if (data.mode !== 'quick' && data.mode !== 'itemized') {
        return { ok: false, status: 400, error: 'Invalid expense mode.' };
      }
      if (!Number.isInteger(data.totalPaise) || data.totalPaise <= 0) {
        return {
          ok: false,
          status: 400,
          error: 'Expense amount must be greater than ₹0.',
        };
      }
      const memberIds = new Set(room.members.map((m) => m.id));
      if (!memberIds.has(data.paidBy)) {
        return { ok: false, status: 400, error: 'Invalid payer selected.' };
      }
      const validSharedBy = Array.from(
        new Set(data.sharedBy.filter((id) => memberIds.has(id)))
      );
      if (validSharedBy.length === 0) {
        return {
          ok: false,
          status: 400,
          error: 'Select at least one participant to split with.',
        };
      }

      const splitMethod = data.splitMethod ?? 'equal';
      if (!['equal', 'exact', 'shares'].includes(splitMethod)) {
        return { ok: false, status: 400, error: 'Invalid split method.' };
      }
      let cleanedCustomSplits: Record<string, number> | undefined;
      let cleanedWeights: Record<string, number> | undefined;

      if (data.mode === 'quick' && splitMethod === 'exact') {
        const rawSplits = data.customSplitsPaise ?? {};
        cleanedCustomSplits = {};
        let sumPaise = 0;
        for (const id of validSharedBy) {
          const val = Math.max(0, Math.round(rawSplits[id] ?? 0));
          if (val > 0) {
            cleanedCustomSplits[id] = val;
            sumPaise += val;
          }
        }
        if (sumPaise !== data.totalPaise) {
          return {
            ok: false,
            status: 400,
            error: `Exact split shares (${formatINR(
              sumPaise
            )}) must match total (${formatINR(data.totalPaise)}).`,
          };
        }
      } else if (data.mode === 'quick' && splitMethod === 'shares') {
        const rawWeights = data.splitWeights ?? {};
        cleanedWeights = {};
        let totalWeight = 0;
        for (const id of validSharedBy) {
          const w = Math.max(0, Math.round(rawWeights[id] ?? 0));
          if (w > 0) {
            cleanedWeights[id] = w;
            totalWeight += w;
          }
        }
        if (totalWeight <= 0) {
          return {
            ok: false,
            status: 400,
            error: 'Assign at least 1 share to a participant.',
          };
        }
      }

      let cleanedLineItems: LineItem[] | undefined;
      let cleanFeePaise: number | undefined;
      let cleanFeeSplitMode: FeeSplitMode | undefined;

      if (data.mode === 'itemized') {
        const rawItems = data.lineItems ?? [];
        if (rawItems.length === 0) {
          return {
            ok: false,
            status: 400,
            error: 'Add at least one bill item.',
          };
        }
        if (rawItems.length > MAX_LINE_ITEMS) {
          return {
            ok: false,
            status: 400,
            error: `A bill can have at most ${MAX_LINE_ITEMS} items.`,
          };
        }
        cleanedLineItems = [];
        let itemSum = 0;
        for (const item of rawItems) {
          const itemName = item.name.trim();
          if (!itemName) {
            return { ok: false, status: 400, error: 'Every item needs a name.' };
          }
          if (itemName.length > 80) {
            return {
              ok: false,
              status: 400,
              error: 'Item names must be 80 characters or fewer.',
            };
          }
          if (!Number.isInteger(item.amountPaise) || item.amountPaise <= 0) {
            return {
              ok: false,
              status: 400,
              error: `Enter a valid price for "${itemName}".`,
            };
          }
          const itemSharedBy = Array.from(
            new Set(item.sharedBy.filter((id) => memberIds.has(id)))
          );
          if (itemSharedBy.length === 0) {
            return {
              ok: false,
              status: 400,
              error: `Select at least one member for "${itemName}".`,
            };
          }
          itemSum += item.amountPaise;
          cleanedLineItems.push({
            id: item.id || makeId('li'),
            name: itemName,
            amountPaise: item.amountPaise,
            sharedBy: itemSharedBy,
          });
        }
        const fee = data.feePaise ?? 0;
        if (!Number.isInteger(fee) || fee < 0) {
          return { ok: false, status: 400, error: 'Invalid fee amount.' };
        }
        if (itemSum + fee !== data.totalPaise) {
          return {
            ok: false,
            status: 400,
            error: `Item total (${formatINR(
              itemSum + fee
            )}) must match the bill total (${formatINR(data.totalPaise)}).`,
          };
        }
        cleanFeePaise = fee;
        cleanFeeSplitMode = data.feeSplitMode ?? 'proportional';
      }

      if (data.id) {
        const previous = room.expenses.find((e) => e.id === data.id);
        if (!previous) {
          return { ok: false, status: 404, error: 'Expense not found.' };
        }
        if (!canManageExpense(room, actor.id, previous)) {
          return {
            ok: false,
            status: 403,
            error: 'Only the person who added this bill or the group owner can edit it.',
          };
        }
        const updatedExpense: Expense = {
          id: data.id,
          roomId: room.id,
          title: cleanTitle,
          mode: data.mode,
          splitMethod: data.mode === 'quick' ? splitMethod : undefined,
          totalPaise: data.totalPaise,
          paidBy: data.paidBy,
          sharedBy: validSharedBy,
          customSplitsPaise: cleanedCustomSplits,
          splitWeights: cleanedWeights,
          lineItems: cleanedLineItems,
          feePaise: cleanFeePaise,
          feeSplitMode: cleanFeeSplitMode,
          createdAt: previous.createdAt,
          updatedAt: nowIso,
          createdBy: previous.createdBy,
        };

        const message =
          previous.totalPaise !== data.totalPaise
            ? `${actor.name} edited '${cleanTitle}' from ${formatINR(
                previous.totalPaise
              )} → ${formatINR(data.totalPaise)}`
            : `${actor.name} updated '${cleanTitle}' (${formatINR(
                data.totalPaise
              )})`;

        const log: AuditLog = {
          id: makeId('log'),
          roomId: room.id,
          actorId: actor.id,
          actorName: actor.name,
          action: 'expense_edited',
          message,
          createdAt: nowIso,
        };

        return {
          ok: true,
          room: {
            ...room,
            expenses: room.expenses.map((e) =>
              e.id === data.id ? updatedExpense : e
            ),
            auditLogs: appendLog(room, log),
            updatedAt: nowIso,
          },
        };
      }

      const newExpense: Expense = {
        id: makeId('exp'),
        roomId: room.id,
        title: cleanTitle,
        mode: data.mode,
        splitMethod: data.mode === 'quick' ? splitMethod : undefined,
        totalPaise: data.totalPaise,
        paidBy: data.paidBy,
        sharedBy: validSharedBy,
        customSplitsPaise: cleanedCustomSplits,
        splitWeights: cleanedWeights,
        lineItems: cleanedLineItems,
        feePaise: cleanFeePaise,
        feeSplitMode: cleanFeeSplitMode,
        createdAt: nowIso,
        createdBy: actor.id,
      };

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'expense_added',
        message: `${actor.name} added '${cleanTitle}' (${formatINR(
          data.totalPaise
        )})`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          expenses: [newExpense, ...room.expenses],
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'expense:delete': {
      const target = room.expenses.find((e) => e.id === action.expenseId);
      if (!target) {
        return { ok: true, room };
      }
      if (!canManageExpense(room, actor.id, target)) {
        return {
          ok: false,
          status: 403,
          error:
            'Only the person who added this bill or the group owner can delete it.',
        };
      }
      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'expense_deleted',
        message: `${actor.name} deleted '${target.title}' (${formatINR(
          target.totalPaise
        )})`,
        createdAt: nowIso,
      };
      return {
        ok: true,
        room: {
          ...room,
          expenses: room.expenses.filter((e) => e.id !== action.expenseId),
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'settlement:initiate': {
      if (action.actorId !== action.fromMemberId) {
        return {
          ok: false,
          status: 403,
          error: 'Only the person paying can mark this transfer as paid.',
        };
      }
      const creditor = room.members.find((m) => m.id === action.toMemberId);
      if (!creditor || creditor.id === actor.id) {
        return { ok: false, status: 400, error: 'Invalid receiver selected.' };
      }
      if (!Number.isInteger(action.amountPaise) || action.amountPaise <= 0) {
        return {
          ok: false,
          status: 400,
          error: 'Settlement amount must be greater than ₹0.',
        };
      }

      const balances = calculateMemberBalances(
        room.members,
        room.expenses,
        room.settlements
      );
      const transfers = simplifyDebts(balances);
      const matchingTransfer = transfers.find(
        (t) =>
          t.fromMemberId === action.fromMemberId &&
          t.toMemberId === action.toMemberId
      );

      if (!matchingTransfer) {
        return {
          ok: false,
          status: 400,
          error: 'No active debt remains for this transfer.',
        };
      }

      const { totalPendingPaise } = getPendingSettlementsForPair(
        room.settlements,
        action.fromMemberId,
        action.toMemberId
      );
      const maxAllowable = Math.max(
        0,
        matchingTransfer.amountPaise - totalPendingPaise
      );
      if (action.amountPaise > maxAllowable) {
        return {
          ok: false,
          status: 400,
          error:
            maxAllowable === 0
              ? `Full amount is already awaiting ${creditor.name}'s confirmation.`
              : `Amount exceeds remaining unconfirmed balance (${formatINR(
                  maxAllowable
                )}).`,
        };
      }

      const cleanNote = action.referenceNote?.trim() || undefined;
      const settlement: Settlement = {
        id: makeId('settle'),
        roomId: room.id,
        fromMemberId: action.fromMemberId,
        toMemberId: action.toMemberId,
        amountPaise: action.amountPaise,
        method: action.method,
        status: 'pending',
        referenceNote: cleanNote,
        createdAt: nowIso,
        recordedBy: actor.id,
      };

      const noteSuffix = cleanNote ? ` (${cleanNote})` : '';
      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'settlement_initiated',
        message: `${actor.name} marked ${formatINR(
          action.amountPaise
        )} paid to ${creditor.name}${noteSuffix} — awaiting confirmation`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          settlements: [settlement, ...room.settlements],
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'settlement:direct_receive': {
      if (action.actorId !== action.toMemberId) {
        return {
          ok: false,
          status: 403,
          error: 'Only the receiver can mark a payment as directly received.',
        };
      }
      const debtor = room.members.find((m) => m.id === action.fromMemberId);
      if (!debtor || debtor.id === actor.id) {
        return { ok: false, status: 400, error: 'Invalid payer selected.' };
      }
      if (!Number.isInteger(action.amountPaise) || action.amountPaise <= 0) {
        return {
          ok: false,
          status: 400,
          error: 'Amount must be greater than ₹0.',
        };
      }

      const balances = calculateMemberBalances(
        room.members,
        room.expenses,
        room.settlements
      );
      const transfers = simplifyDebts(balances);
      const matchingTransfer = transfers.find(
        (t) =>
          t.fromMemberId === action.fromMemberId &&
          t.toMemberId === action.toMemberId
      );
      if (!matchingTransfer) {
        return {
          ok: false,
          status: 400,
          error: 'No active debt remains for this transfer.',
        };
      }
      const { totalPendingPaise } = getPendingSettlementsForPair(
        room.settlements,
        action.fromMemberId,
        action.toMemberId
      );
      const maxAllowable = Math.max(
        0,
        matchingTransfer.amountPaise - totalPendingPaise
      );
      if (action.amountPaise > maxAllowable) {
        return {
          ok: false,
          status: 400,
          error: `Amount exceeds remaining balance (${formatINR(
            maxAllowable
          )}).`,
        };
      }

      const cleanNote = action.referenceNote?.trim() || undefined;
      const settlement: Settlement = {
        id: makeId('settle'),
        roomId: room.id,
        fromMemberId: action.fromMemberId,
        toMemberId: action.toMemberId,
        amountPaise: action.amountPaise,
        method: action.method,
        status: 'confirmed',
        referenceNote: cleanNote,
        createdAt: nowIso,
        recordedBy: actor.id,
        confirmedAt: nowIso,
        confirmedBy: actor.id,
      };

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'settlement_confirmed',
        message: `${actor.name} recorded ${formatINR(
          action.amountPaise
        )} received from ${debtor.name} (${action.method.toUpperCase()})`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          settlements: [settlement, ...room.settlements],
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'settlement:confirm': {
      const target = room.settlements.find((s) => s.id === action.settlementId);
      if (!target) {
        return { ok: false, status: 404, error: 'Settlement claim not found.' };
      }
      if (action.actorId !== target.toMemberId) {
        return {
          ok: false,
          status: 403,
          error: 'Only the receiving member can confirm this payment.',
        };
      }
      if (target.status === 'confirmed') {
        return { ok: true, room };
      }
      if (target.status !== 'pending') {
        return {
          ok: false,
          status: 400,
          error: 'This payment claim is no longer pending.',
        };
      }

      const debtorName =
        room.members.find((m) => m.id === target.fromMemberId)?.name ??
        'Member';

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'settlement_confirmed',
        message: `${actor.name} confirmed ${formatINR(
          target.amountPaise
        )} received from ${debtorName}`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          settlements: room.settlements.map((s) =>
            s.id === target.id
              ? {
                  ...s,
                  status: 'confirmed',
                  confirmedAt: nowIso,
                  confirmedBy: actor.id,
                }
              : s
          ),
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'settlement:reject': {
      const target = room.settlements.find((s) => s.id === action.settlementId);
      if (!target) {
        return { ok: false, status: 404, error: 'Settlement claim not found.' };
      }
      if (action.actorId !== target.toMemberId) {
        return {
          ok: false,
          status: 403,
          error: 'Only the receiving member can reject this payment claim.',
        };
      }
      if (target.status === 'rejected') {
        return { ok: true, room };
      }
      if (target.status !== 'pending') {
        return {
          ok: false,
          status: 400,
          error: 'This payment claim is no longer pending.',
        };
      }

      const debtorName =
        room.members.find((m) => m.id === target.fromMemberId)?.name ??
        'Member';
      const cleanReason = action.reason?.trim() || undefined;
      const reasonSuffix = cleanReason ? ` (${cleanReason})` : '';

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'settlement_rejected',
        message: `${actor.name} marked ${formatINR(
          target.amountPaise
        )} from ${debtorName} as not received${reasonSuffix}`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          settlements: room.settlements.map((s) =>
            s.id === target.id
              ? {
                  ...s,
                  status: 'rejected',
                  rejectionReason: cleanReason,
                  confirmedAt: nowIso,
                  confirmedBy: actor.id,
                }
              : s
          ),
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'settlement:nudge': {
      if (action.actorId !== action.toMemberId) {
        return {
          ok: false,
          status: 403,
          error: 'Only the person owed can send a nudge.',
        };
      }
      const debtor = room.members.find((m) => m.id === action.fromMemberId);
      if (!debtor) {
        return { ok: false, status: 404, error: 'Member not found.' };
      }
      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'settlement_nudged',
        message: `${actor.name} nudged ${debtor.name} for ${formatINR(
          action.amountPaise
        )}`,
        createdAt: nowIso,
      };
      return {
        ok: true,
        room: {
          ...room,
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'member:update_upi': {
      if (action.actorId !== action.memberId) {
        return {
          ok: false,
          status: 403,
          error: 'You can only update your own UPI ID.',
        };
      }
      const target = room.members.find((m) => m.id === action.memberId);
      if (!target) {
        return { ok: false, status: 404, error: 'Member not found.' };
      }
      const cleanedUpi = action.upiId.trim();
      if (cleanedUpi && !isValidUpiId(cleanedUpi)) {
        return { ok: false, status: 400, error: 'Invalid UPI ID format.' };
      }

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'room_updated',
        message: `${actor.name} updated ${target.name}'s UPI ID`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          members: room.members.map((m) =>
            m.id === action.memberId
              ? { ...m, upiId: cleanedUpi || undefined }
              : m
          ),
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'member:update_avatar': {
      const target = room.members.find((m) => m.id === action.memberId);
      if (!target) {
        return { ok: false, status: 404, error: 'Member not found.' };
      }
      if (action.actorId !== action.memberId) {
        return {
          ok: false,
          status: 403,
          error: 'You can only update your own profile photo.',
        };
      }
      const rawAvatar = action.avatarUrl?.trim() ?? '';
      if (rawAvatar && !isValidAvatarUrl(rawAvatar)) {
        return {
          ok: false,
          status: 400,
          error: 'Invalid or oversized profile photo. Use a PNG, JPEG, or WebP image.',
        };
      }

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'room_updated',
        message: rawAvatar
          ? `${actor.name} updated their profile photo`
          : `${actor.name} removed their profile photo`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          members: room.members.map((m) =>
            m.id === action.memberId
              ? { ...m, avatarUrl: rawAvatar || undefined }
              : m
          ),
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'room:update': {
      if (!isOwner(room, actor.id)) {
        return {
          ok: false,
          status: 403,
          error: 'Only the group owner can change group settings or members.',
        };
      }
      const cleanName = action.name.trim();
      if (!cleanName) {
        return { ok: false, status: 400, error: 'Group name is required.' };
      }
      if (cleanName.length > MAX_ROOM_NAME_LENGTH) {
        return {
          ok: false,
          status: 400,
          error: `Group name must be ${MAX_ROOM_NAME_LENGTH} characters or fewer.`,
        };
      }
      if (!['flat', 'trip', 'circle', 'dinner'].includes(action.groupType)) {
        return { ok: false, status: 400, error: 'Invalid group type.' };
      }
      if (action.members.length < 2 || action.members.length > 12) {
        return {
          ok: false,
          status: 400,
          error: 'A group must have between 2 and 12 members.',
        };
      }

      const activeIds = new Set<string>();
      for (const exp of room.expenses) {
        activeIds.add(exp.paidBy);
        exp.sharedBy.forEach((id) => activeIds.add(id));
        exp.lineItems?.forEach((li) =>
          li.sharedBy.forEach((id) => activeIds.add(id))
        );
      }
      for (const s of room.settlements) {
        activeIds.add(s.fromMemberId);
        activeIds.add(s.toMemberId);
      }

      const nextIds = new Set(action.members.map((m) => m.id));
      const ownerId = ownerIdOf(room);
      if (ownerId && !nextIds.has(ownerId)) {
        return {
          ok: false,
          status: 400,
          error: 'The group owner cannot be removed from the group.',
        };
      }
      for (const activeId of activeIds) {
        if (!nextIds.has(activeId)) {
          const missingName =
            room.members.find((m) => m.id === activeId)?.name ?? 'A member';
          return {
            ok: false,
            status: 400,
            error: `${missingName} has existing activity and cannot be removed.`,
          };
        }
      }

      const existingIds = new Set(room.members.map((m) => m.id));
      const newPins = action.newMemberPins ?? {};
      const cleanedMembers: Member[] = [];
      const seenNames = new Set<string>();
      const seenIds = new Set<string>();
      for (const m of action.members) {
        if (seenIds.has(m.id)) {
          return {
            ok: false,
            status: 400,
            error: 'Every member must have a unique id.',
          };
        }
        seenIds.add(m.id);
        const name = m.name.trim();
        const upi = m.upiId?.trim();
        if (!name) {
          return {
            ok: false,
            status: 400,
            error: 'Every member must have a name.',
          };
        }
        if (name.length > MAX_MEMBER_NAME_LENGTH) {
          return {
            ok: false,
            status: 400,
            error: `Member names must be ${MAX_MEMBER_NAME_LENGTH} characters or fewer.`,
          };
        }
        const nameKey = name.toLowerCase();
        if (seenNames.has(nameKey)) {
          return {
            ok: false,
            status: 400,
            error: `Duplicate member name "${name}". Give each person a unique name or nickname.`,
          };
        }
        seenNames.add(nameKey);
        if (upi && !isValidUpiId(upi)) {
          return {
            ok: false,
            status: 400,
            error: `"${upi}" is not a valid UPI ID.`,
          };
        }
        if (!existingIds.has(m.id)) {
          const pinForNew = newPins[m.id] ?? '';
          if (!/^\d{4}$/.test(pinForNew)) {
            return {
              ok: false,
              status: 400,
              error: `Set a 4-digit PIN for new member "${name}".`,
            };
          }
        }
        const existingMember = room.members.find((em) => em.id === m.id);
        const nextAvatarUrl =
          existingMember?.avatarUrl ??
          (isValidAvatarUrl(m.avatarUrl) ? m.avatarUrl : undefined);
        cleanedMembers.push({
          id: m.id,
          name,
          upiId: upi || undefined,
          avatarUrl: nextAvatarUrl,
          hasPin: true,
        });
      }

      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'room_updated',
        message: `${actor.name} updated group settings for '${cleanName}'`,
        createdAt: nowIso,
      };

      return {
        ok: true,
        room: {
          ...room,
          name: cleanName,
          groupType: action.groupType,
          ownerId: ownerIdOf(room),
          members: cleanedMembers,
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }

    case 'member:set_pin': {
      const target = room.members.find((m) => m.id === action.memberId);
      if (!target) {
        return { ok: false, status: 404, error: 'Member not found.' };
      }
      if (action.actorId !== action.memberId) {
        return {
          ok: false,
          status: 403,
          error: 'Only the member themselves can update their PIN.',
        };
      }
      if (!/^\d{4}$/.test(action.newPin)) {
        return {
          ok: false,
          status: 400,
          error: 'PIN must be exactly 4 digits.',
        };
      }
      const log: AuditLog = {
        id: makeId('log'),
        roomId: room.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'room_updated',
        message: `${target.name} updated their 4-digit seat PIN`,
        createdAt: nowIso,
      };
      return {
        ok: true,
        room: {
          ...room,
          members: room.members.map((m) =>
            m.id === target.id ? { ...m, hasPin: true } : m
          ),
          auditLogs: appendLog(room, log),
          updatedAt: nowIso,
        },
      };
    }
  }
}
