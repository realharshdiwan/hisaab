import type { Expense } from '../types/ledger.ts';

/**
 * Parse a rupees input (string or number) into exact integer paise.
 * Avoids floating-point multiplication errors like 19.99 * 100 = 1998.9999999999998.
 */
export function rupeesToPaise(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      return 0;
    }
    return Math.round(input * 100);
  }

  const trimmed = input.replace(/[₹,\s]/g, '').trim();
  if (!trimmed) {
    return 0;
  }

  const match = /^(\d+)(?:\.(\d*))?$/.exec(trimmed);
  if (!match) {
    return 0;
  }

  const wholePart = Number.parseInt(match[1], 10);
  const fracRaw = match[2] ?? '';
  const padded = (fracRaw + '000').slice(0, 3);
  const twoDigits = Number.parseInt(padded.slice(0, 2), 10);
  const thirdDigit = Number.parseInt(padded[2], 10);
  const roundedFrac = thirdDigit >= 5 ? twoDigits + 1 : twoDigits;

  return wholePart * 100 + roundedFrac;
}

/**
 * Convert integer paise into a plain decimal string (e.g. 10050 -> "100.50").
 */
export function paiseToRupeesDecimal(paise: number): string {
  const safePaise = Math.max(0, Math.round(paise));
  const whole = Math.floor(safePaise / 100);
  const rem = safePaise % 100;
  return `${whole}.${String(rem).padStart(2, '0')}`;
}

/**
 * Convert integer paise into an editable input string (e.g. 10000 -> "100", 10050 -> "100.50").
 */
export function paiseToInputString(paise: number): string {
  if (paise <= 0) {
    return '';
  }
  if (paise % 100 === 0) {
    return String(paise / 100);
  }
  return paiseToRupeesDecimal(paise);
}

/**
 * Format integer paise using Indian numbering system (en-IN) with Rupee symbol.
 */
export function formatINR(
  paise: number,
  options: { showSign?: boolean; alwaysDecimals?: boolean } = {}
): string {
  const { showSign = false, alwaysDecimals = false } = options;
  const rounded = Math.round(paise);
  const absPaise = Math.abs(rounded);
  const hasRemainder = absPaise % 100 !== 0;

  const wholeRupees = Math.floor(absPaise / 100);
  const remPaise = absPaise % 100;

  const formattedWhole = wholeRupees.toLocaleString('en-IN');
  const decimalPart =
    hasRemainder || alwaysDecimals ? `.${String(remPaise).padStart(2, '0')}` : '';

  const signPrefix =
    rounded < 0 ? '-' : showSign && rounded > 0 ? '+' : '';

  return `${signPrefix}₹${formattedWhole}${decimalPart}`;
}

/**
 * Deterministic integer-paise equal split.
 */
export function splitEquallyPaise(
  totalPaise: number,
  participantIds: string[]
): Record<string, number> {
  const result: Record<string, number> = {};
  const uniqueIds = Array.from(new Set(participantIds));
  const count = uniqueIds.length;

  if (count === 0) {
    return result;
  }

  const safeTotal = Math.max(0, Math.round(totalPaise));
  const base = Math.floor(safeTotal / count);
  const remainder = safeTotal % count;

  uniqueIds.forEach((id, index) => {
    result[id] = base + (index < remainder ? 1 : 0);
  });

  return result;
}

/**
 * Deterministic proportional integer-paise split using Hamilton's largest-remainder method.
 */
export function splitProportionalPaise(
  totalPaise: number,
  weightsById: Record<string, number>,
  participantIds: string[]
): Record<string, number> {
  const uniqueIds = Array.from(new Set(participantIds));
  const count = uniqueIds.length;
  const result: Record<string, number> = {};

  if (count === 0) {
    return result;
  }

  const safeTotal = Math.max(0, Math.round(totalPaise));
  if (safeTotal === 0) {
    uniqueIds.forEach((id) => {
      result[id] = 0;
    });
    return result;
  }

  let totalWeight = 0;
  for (const id of uniqueIds) {
    totalWeight += Math.max(0, Math.round(weightsById[id] ?? 0));
  }

  if (totalWeight <= 0) {
    return splitEquallyPaise(safeTotal, uniqueIds);
  }

  const totalBig = BigInt(safeTotal);
  const weightSumBig = BigInt(totalWeight);

  interface Part {
    id: string;
    index: number;
    floorShare: number;
    rem: bigint;
  }

  let allocated = 0;
  const parts: Part[] = uniqueIds.map((id, index) => {
    const w = BigInt(Math.max(0, Math.round(weightsById[id] ?? 0)));
    const numerator = totalBig * w;
    const floorShare = Number(numerator / weightSumBig);
    const rem = numerator % weightSumBig;
    allocated += floorShare;
    result[id] = floorShare;
    return { id, index, floorShare, rem };
  });

  const leftover = safeTotal - allocated;
  if (leftover > 0) {
    const sorted = [...parts].sort((a, b) => {
      if (b.rem > a.rem) return 1;
      if (b.rem < a.rem) return -1;
      return a.index - b.index;
    });
    for (let i = 0; i < leftover; i++) {
      const target = sorted[i];
      result[target.id] += 1;
    }
  }

  return result;
}

/**
 * Compute exact integer-paise consumption per member for any Expense.
 */
export function computeExpenseConsumption(
  expense: Expense
): Record<string, number> {
  const consumption: Record<string, number> = {};

  const addShare = (memberId: string, paise: number) => {
    consumption[memberId] = (consumption[memberId] ?? 0) + paise;
  };

  if (expense.mode === 'quick' || !expense.lineItems || expense.lineItems.length === 0) {
    if (
      expense.splitMethod === 'exact' &&
      expense.customSplitsPaise &&
      Object.keys(expense.customSplitsPaise).length > 0
    ) {
      let assigned = 0;
      const participants = expense.sharedBy.length > 0
        ? expense.sharedBy
        : Object.keys(expense.customSplitsPaise);
      for (const memberId of participants) {
        const raw = Math.max(0, Math.round(expense.customSplitsPaise[memberId] ?? 0));
        if (raw > 0) {
          addShare(memberId, raw);
          assigned += raw;
        }
      }
      // Fallback if customSplitsPaise didn't match totalPaise
      if (assigned === expense.totalPaise) {
        return consumption;
      }
      // Clear partial and fall back cleanly to equal if corrupted
      for (const key of Object.keys(consumption)) {
        delete consumption[key];
      }
    }

    if (
      expense.splitMethod === 'shares' &&
      expense.splitWeights &&
      expense.sharedBy.length > 0
    ) {
      const shares = splitProportionalPaise(
        expense.totalPaise,
        expense.splitWeights,
        expense.sharedBy
      );
      for (const [memberId, share] of Object.entries(shares)) {
        if (share > 0) addShare(memberId, share);
      }
      return consumption;
    }

    const shares = splitEquallyPaise(expense.totalPaise, expense.sharedBy);
    for (const [memberId, share] of Object.entries(shares)) {
      addShare(memberId, share);
    }
    return consumption;
  }

  const itemSubtotalsByMember: Record<string, number> = {};
  const participantSet = new Set<string>();

  for (const item of expense.lineItems) {
    const itemParticipants = item.sharedBy.length > 0 ? item.sharedBy : expense.sharedBy;
    const shares = splitEquallyPaise(item.amountPaise, itemParticipants);
    for (const [memberId, share] of Object.entries(shares)) {
      participantSet.add(memberId);
      itemSubtotalsByMember[memberId] = (itemSubtotalsByMember[memberId] ?? 0) + share;
      addShare(memberId, share);
    }
  }

  const feePaise = Math.max(0, Math.round(expense.feePaise ?? 0));
  if (feePaise > 0) {
    const orderedParticipants = [
      ...expense.sharedBy.filter((id) => participantSet.has(id)),
      ...Array.from(participantSet).filter((id) => !expense.sharedBy.includes(id)),
    ];
    const targetParticipants =
      orderedParticipants.length > 0 ? orderedParticipants : expense.sharedBy;

    const feeShares =
      expense.feeSplitMode === 'equal'
        ? splitEquallyPaise(feePaise, targetParticipants)
        : splitProportionalPaise(feePaise, itemSubtotalsByMember, targetParticipants);

    for (const [memberId, feeShare] of Object.entries(feeShares)) {
      addShare(memberId, feeShare);
    }
  }

  return consumption;
}
