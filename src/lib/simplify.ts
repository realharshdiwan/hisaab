import type {
  Expense,
  Member,
  MemberBalance,
  Settlement,
  Transfer,
} from '../types/ledger.ts';
import { computeExpenseConsumption } from './money.ts';

/**
 * Compute exact integer-paise net positions for every group member.
 * Only CONFIRMED settlements affect official net balances.
 * Pending or rejected settlements do not clear debts until receiver confirms.
 */
export function calculateMemberBalances(
  members: Member[],
  expenses: Expense[],
  settlements: Settlement[]
): MemberBalance[] {
  const map = new Map<string, MemberBalance>();

  for (const member of members) {
    map.set(member.id, {
      memberId: member.id,
      totalPaidPaise: 0,
      totalConsumedPaise: 0,
      settlementsPaidPaise: 0,
      settlementsReceivedPaise: 0,
      netPaise: 0,
    });
  }

  for (const expense of expenses) {
    const payer = map.get(expense.paidBy);
    const consumption = computeExpenseConsumption(expense);
    let distributedTotal = 0;

    for (const [memberId, sharePaise] of Object.entries(consumption)) {
      const consumer = map.get(memberId);
      if (consumer) {
        consumer.totalConsumedPaise += sharePaise;
        distributedTotal += sharePaise;
      }
    }

    if (payer) {
      payer.totalPaidPaise += distributedTotal > 0 ? distributedTotal : expense.totalPaise;
    }
  }

  for (const settlement of settlements) {
    // Only confirmed settlements reduce debt; pending/rejected stay unverified
    const isConfirmed = !settlement.status || settlement.status === 'confirmed';
    if (!isConfirmed) continue;

    const from = map.get(settlement.fromMemberId);
    const to = map.get(settlement.toMemberId);
    if (from && to && from.memberId !== to.memberId && settlement.amountPaise > 0) {
      from.settlementsPaidPaise += settlement.amountPaise;
      to.settlementsReceivedPaise += settlement.amountPaise;
    }
  }

  return members.map((member) => {
    const entry = map.get(member.id)!;
    entry.netPaise =
      entry.totalPaidPaise -
      entry.totalConsumedPaise +
      entry.settlementsPaidPaise -
      entry.settlementsReceivedPaise;
    return entry;
  });
}

/**
 * Greedy min-cash-flow debt simplification.
 */
export function simplifyDebts(balances: MemberBalance[]): Transfer[] {
  const creditors: Array<{ memberId: string; amount: number }> = [];
  const debtors: Array<{ memberId: string; amount: number }> = [];

  for (const b of balances) {
    if (b.netPaise > 0) {
      creditors.push({ memberId: b.memberId, amount: b.netPaise });
    } else if (b.netPaise < 0) {
      debtors.push({ memberId: b.memberId, amount: -b.netPaise });
    }
  }

  const transfers: Transfer[] = [];

  const sortDesc = (
    a: { memberId: string; amount: number },
    b: { memberId: string; amount: number }
  ) => {
    if (b.amount !== a.amount) return b.amount - a.amount;
    return a.memberId.localeCompare(b.memberId);
  };

  while (creditors.length > 0 && debtors.length > 0) {
    creditors.sort(sortDesc);
    debtors.sort(sortDesc);

    const topCreditor = creditors[0];
    const topDebtor = debtors[0];

    const settled = Math.min(topCreditor.amount, topDebtor.amount);
    if (settled > 0) {
      transfers.push({
        fromMemberId: topDebtor.memberId,
        toMemberId: topCreditor.memberId,
        amountPaise: settled,
      });
    }

    topCreditor.amount -= settled;
    topDebtor.amount -= settled;

    if (topCreditor.amount === 0) {
      creditors.shift();
    }
    if (topDebtor.amount === 0) {
      debtors.shift();
    }
  }

  return transfers;
}

/**
 * Returns pending settlements awaiting receiver confirmation for a specific debtor -> creditor pair.
 */
export function getPendingSettlementsForPair(
  settlements: Settlement[],
  fromMemberId: string,
  toMemberId: string
): { items: Settlement[]; totalPendingPaise: number } {
  const items = settlements.filter(
    (s) =>
      s.status === 'pending' &&
      s.fromMemberId === fromMemberId &&
      s.toMemberId === toMemberId
  );
  const totalPendingPaise = items.reduce((sum, s) => sum + s.amountPaise, 0);
  return { items, totalPendingPaise };
}
