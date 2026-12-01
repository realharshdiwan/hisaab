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

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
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
      const validSharedBy = data.sharedBy.filter((id) => memberIds.has(id));
      if (validSharedBy.length === 0) {
        return {
          ok: false,
          status: 400,
          error: 'Select at least one participant to split with.',
        };
      }

      const splitMethod = data.splitMethod ?? 'equal';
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

      if (data.id) {
        const previous = room.expenses.find((e) => e.id === data.id);
        if (!previous) {
          return { ok: false, status: 404, error: 'Expense not found.' };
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
          lineItems: data.lineItems,
          feePaise: data.feePaise,
          feeSplitMode: data.feeSplitMode,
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
            auditLogs: [log, ...room.auditLogs],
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
        lineItems: data.lineItems,
        feePaise: data.feePaise,
        feeSplitMode: data.feeSplitMode,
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
          auditLogs: [log, ...room.auditLogs],
          updatedAt: nowIso,
        },
      };
    }

    case 'expense:delete': {
      const target = room.expenses.find((e) => e.id === action.expenseId);
      if (!target) {
        return { ok: true, room };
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
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
          updatedAt: nowIso,
        },
      };
    }

    case 'member:update_upi': {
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
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
          updatedAt: nowIso,
        },
      };
    }

    case 'room:update': {
      const cleanName = action.name.trim();
      if (!cleanName) {
        return { ok: false, status: 400, error: 'Group name is required.' };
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
      for (const m of action.members) {
        const name = m.name.trim();
        const upi = m.upiId?.trim();
        if (!name) {
          return {
            ok: false,
            status: 400,
            error: 'Every member must have a name.',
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
          members: cleanedMembers,
          auditLogs: [log, ...room.auditLogs],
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
          auditLogs: [log, ...room.auditLogs],
          updatedAt: nowIso,
        },
      };
    }
  }
}
