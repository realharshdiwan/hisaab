import { ChevronDown, Pencil, Search, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { computeExpenseConsumption, formatINR } from '../lib/money.ts';
import type { AuditLog, Expense, Member, Settlement } from '../types/ledger.ts';
import { MemberAvatar } from './MemberAvatar.tsx';

interface ExpenseFeedProps {
  members: Member[];
  expenses: Expense[];
  settlements: Settlement[];
  auditLogs: AuditLog[];
  viewerId: string;
  isPreviewOnly: boolean;
  onEditExpense: (expense: Expense) => void;
  onDeleteExpense: (expense: Expense) => void;
}

type FeedFilter = 'all' | 'expenses' | 'activity';

type FeedEntry =
  | { kind: 'expense'; createdAt: string; item: Expense }
  | { kind: 'settlement'; createdAt: string; item: Settlement }
  | { kind: 'audit'; createdAt: string; item: AuditLog };

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatNameList(ids: string[], memberById: Map<string, Member>): string {
  const names = ids
    .map((id) => memberById.get(id)?.name)
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return 'No one';
  if (names.length === memberById.size && memberById.size > 2) {
    return `All ${names.length} members`;
  }
  return names.join(', ');
}

export function ExpenseFeed({
  members,
  expenses,
  settlements,
  auditLogs,
  viewerId,
  isPreviewOnly,
  onEditExpense,
  onDeleteExpense,
}: ExpenseFeedProps) {
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [mineOnly, setMineOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const memberById = new Map<string, Member>(members.map((m) => [m.id, m]));
  const query = searchQuery.trim().toLowerCase();

  const entries: FeedEntry[] = [];
  if (filter === 'all' || filter === 'expenses') {
    for (const exp of expenses) {
      if (mineOnly) {
        const consumption = computeExpenseConsumption(exp);
        if (exp.paidBy !== viewerId && (consumption[viewerId] ?? 0) === 0) {
          continue;
        }
      }
      if (query) {
        const payerName = (memberById.get(exp.paidBy)?.name ?? '').toLowerCase();
        const titleMatch = exp.title.toLowerCase().includes(query);
        const payerMatch = payerName.includes(query);
        const itemMatch = exp.lineItems?.some((li) =>
          li.name.toLowerCase().includes(query)
        );
        if (!titleMatch && !payerMatch && !itemMatch) continue;
      }
      entries.push({ kind: 'expense', createdAt: exp.createdAt, item: exp });
    }
  }
  if (filter === 'all' || filter === 'activity') {
    for (const s of settlements) {
      if (mineOnly && s.fromMemberId !== viewerId && s.toMemberId !== viewerId) {
        continue;
      }
      if (query) {
        const fromName = (memberById.get(s.fromMemberId)?.name ?? '').toLowerCase();
        const toName = (memberById.get(s.toMemberId)?.name ?? '').toLowerCase();
        const note = (s.referenceNote ?? '').toLowerCase();
        if (!fromName.includes(query) && !toName.includes(query) && !note.includes(query)) {
          continue;
        }
      }
      entries.push({ kind: 'settlement', createdAt: s.createdAt, item: s });
    }
    for (const log of auditLogs) {
      if (
        filter === 'all' &&
        (log.action === 'expense_added' ||
          log.action === 'settlement_initiated' ||
          log.action === 'settlement_confirmed' ||
          log.action === 'settlement_rejected' ||
          log.action === 'settlement_nudged' ||
          log.action === 'settlement_recorded')
      ) {
        continue;
      }
      if (mineOnly && log.actorId !== viewerId) continue;
      if (query && !log.message.toLowerCase().includes(query)) continue;
      entries.push({ kind: 'audit', createdAt: log.createdAt, item: log });
    }
  }

  entries.sort((a, b) => {
    const timeDiff =
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.item.id.localeCompare(a.item.id);
  });

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasAnyContent =
    expenses.length > 0 || settlements.length > 0 || auditLogs.length > 0;

  return (
    <section aria-label="Ledger feed" className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#111111]">Ledger Feed</h2>
        <div className="flex items-center gap-1.5">
          {hasAnyContent && (
            <button
              type="button"
              onClick={() => setMineOnly((prev) => !prev)}
              aria-pressed={mineOnly}
              className={`min-h-[36px] whitespace-nowrap rounded-xl px-3 py-1 text-xs font-medium transition-colors ${
                mineOnly
                  ? 'bg-[#111111] text-white'
                  : 'border border-[#E7E5DF] bg-white text-[#555555] hover:text-[#111111]'
              }`}
            >
              Mine
            </button>
          )}
          <div
            role="tablist"
            aria-label="Filter feed"
            className="flex items-center gap-0.5 rounded-xl border border-[#E7E5DF] bg-white p-0.5"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'expenses', label: 'Expenses' },
                { id: 'activity', label: 'Activity' },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[32px] whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#111111] text-white'
                      : 'text-[#666666] hover:text-[#111111]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {hasAnyContent && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#888888]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search bills, items, or person..."
            aria-label="Search ledger feed"
            className="min-h-[42px] w-full rounded-xl border border-[#E7E5DF] bg-white py-2 pl-9 pr-9 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#111111] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 inline-flex min-h-[34px] min-w-[34px] -translate-y-1/2 items-center justify-center rounded-lg text-[#666666] hover:text-[#111111]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="rounded-2xl border border-[#E7E5DF] bg-white px-4 py-9 text-center">
          <p className="text-sm font-medium text-[#111111]">
            {hasAnyContent ? 'No matching entries' : 'No entries yet'}
          </p>
          <p className="mt-1 text-xs text-[#666666]">
            {hasAnyContent
              ? 'Try clearing your search or switching back to All.'
              : 'Tap Add Expense to log your first group bill or split.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {entries.map((entry) => {
            if (entry.kind === 'audit') {
              const log = entry.item;
              return (
                <div
                  key={`audit-${log.id}`}
                  className="flex items-baseline justify-between gap-3 px-2 py-1.5 text-xs text-[#666666]"
                >
                  <p className="min-w-0 leading-relaxed">{log.message}</p>
                  <span className="font-mono-nums shrink-0 text-[11px] text-[#666666]">
                    {formatTimestamp(log.createdAt)}
                  </span>
                </div>
              );
            }

            if (entry.kind === 'settlement') {
              const s = entry.item;
              const fromName =
                memberById.get(s.fromMemberId)?.name ?? 'Unknown';
              const toName = memberById.get(s.toMemberId)?.name ?? 'Unknown';
              const status = s.status ?? 'confirmed';

              const statusText =
                status === 'pending'
                  ? `Pending confirmation from ${toName}`
                  : status === 'rejected'
                  ? `Marked not received by ${toName}${
                      s.rejectionReason ? ` (${s.rejectionReason})` : ''
                    }`
                  : `Confirmed via ${s.method === 'upi' ? 'UPI' : 'Cash'}`;

              const amountColor =
                status === 'pending'
                  ? 'text-[#B45309]'
                  : status === 'rejected'
                  ? 'text-[#B91C1C] line-through'
                  : 'text-[#15803D]';

              return (
                <div
                  key={`settlement-${s.id}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[#E7E5DF] bg-white px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#111111]">
                      {fromName} → {toName}
                    </p>
                    <p className="mt-0.5 text-xs text-[#666666]">
                      <span>{statusText}</span>
                      {s.referenceNote && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono-nums">{s.referenceNote}</span>
                        </>
                      )}
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono-nums">
                        {formatTimestamp(s.createdAt)}
                      </span>
                    </p>
                  </div>
                  <span
                    className={`font-mono-nums shrink-0 text-sm font-semibold ${amountColor}`}
                  >
                    {formatINR(s.amountPaise)}
                  </span>
                </div>
              );
            }

            const expense = entry.item;
            const payerMember = memberById.get(expense.paidBy);
            const payerRawName = payerMember?.name ?? 'Unknown';
            const payerName =
              expense.paidBy === viewerId
                ? `${payerRawName} (You)`
                : payerRawName;
            const creatorName = memberById.get(expense.createdBy)?.name;

            const consumption = computeExpenseConsumption(expense);
            const viewerShare = consumption[viewerId] ?? 0;
            const consumerIds = Object.keys(consumption).filter(
              (id) => (consumption[id] ?? 0) > 0
            );
            const payerExcluded = !consumerIds.includes(expense.paidBy);
            const isItemized =
              expense.mode === 'itemized' &&
              Boolean(expense.lineItems && expense.lineItems.length > 0);
            const isUnequalQuick =
              !isItemized &&
              (expense.splitMethod === 'exact' ||
                expense.splitMethod === 'shares');
            const isExpanded = Boolean(expandedIds[expense.id]);
            const isConfirmingDelete = confirmDeleteId === expense.id;

            const splitDetailLabel = (() => {
              if (isItemized || consumerIds.length === 0) return '';
              if (expense.splitMethod === 'exact') return 'Exact split';
              if (expense.splitMethod === 'shares') return 'By shares';
              const baseShare = Math.floor(
                expense.totalPaise / consumerIds.length
              );
              return `${formatINR(baseShare)} each`;
            })();

            return (
              <article
                key={`expense-${expense.id}`}
                data-testid="expense-card"
                className="rounded-2xl border border-[#E7E5DF] bg-white"
              >
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <MemberAvatar
                        name={payerRawName}
                        avatarUrl={payerMember?.avatarUrl}
                        memberId={payerMember?.id}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#111111]">
                          {expense.title}
                        </h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#666666]">
                          <span>Paid by {payerName}</span>
                          <span aria-hidden="true"> · </span>
                          <span>
                            For {formatNameList(consumerIds, memberById)}
                            {payerExcluded ? ' (payer excluded)' : ''}
                          </span>
                          {splitDetailLabel && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono-nums">
                                {splitDetailLabel}
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="font-mono-nums text-base font-semibold text-[#111111]">
                        {formatINR(expense.totalPaise)}
                      </p>
                      {viewerShare > 0 ? (
                        <p className="font-mono-nums mt-0.5 text-[11px] text-[#666666]">
                          Your share {formatINR(viewerShare)}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-[11px] text-[#666666]">
                          Not in split
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E5DF] pt-2.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <time
                        dateTime={expense.createdAt}
                        className="font-mono-nums text-[11px] text-[#666666]"
                      >
                        {formatTimestamp(expense.createdAt)}
                      </time>
                      {creatorName && expense.createdBy !== expense.paidBy && (
                        <>
                          <span className="text-[#CFCBC2]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] text-[#666666]">
                            Added by {creatorName}
                          </span>
                        </>
                      )}
                      {(isItemized || isUnequalQuick) && (
                        <>
                          <span className="text-[#CFCBC2]" aria-hidden="true">
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleExpand(expense.id)}
                            aria-expanded={isExpanded}
                            className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[#111111] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
                          >
                            <span>
                              {isItemized
                                ? isExpanded
                                  ? `Hide ${expense.lineItems?.length ?? 0} items`
                                  : `View ${expense.lineItems?.length ?? 0} items`
                                : isExpanded
                                ? 'Hide shares'
                                : 'View shares'}
                            </span>
                            <ChevronDown
                              className={`h-3.5 w-3.5 transition-transform duration-150 ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        </>
                      )}
                    </div>

                    {!isPreviewOnly &&
                      (isConfirmingDelete ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteExpense(expense);
                            }}
                            className="min-h-[36px] rounded-xl bg-[#B91C1C] px-3 py-1 text-xs font-medium text-white hover:bg-[#991B1B]"
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[36px] rounded-xl bg-[#F6F6F3] px-3 py-1 text-xs font-medium text-[#111111] hover:bg-[#ECEAE4]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onEditExpense(expense)}
                            aria-label={`Edit ${expense.title}`}
                            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(expense.id)}
                            aria-label={`Delete ${expense.title}`}
                            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                  </div>
                </div>

                {isExpanded && (isItemized || isUnequalQuick) && (
                  <div className="border-t border-[#E7E5DF] bg-[#F6F6F3]/80 px-4 py-3">
                    {isItemized && expense.lineItems && (
                      <table className="mb-2.5 w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E7E5DF] text-left text-[#666666]">
                            <th className="pb-1.5 font-medium">Item</th>
                            <th className="pb-1.5 font-medium">Shared by</th>
                            <th className="pb-1.5 text-right font-medium">
                              Amount
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E7E5DF]">
                          {expense.lineItems.map((line) => (
                            <tr key={line.id}>
                              <td className="py-2 pr-2 font-medium text-[#111111]">
                                {line.name}
                              </td>
                              <td className="py-2 pr-2 text-[#666666]">
                                {formatNameList(line.sharedBy, memberById)}
                              </td>
                              <td className="font-mono-nums py-2 text-right font-medium text-[#111111]">
                                {formatINR(line.amountPaise)}
                              </td>
                            </tr>
                          ))}
                          {(expense.feePaise ?? 0) > 0 && (
                            <tr>
                              <td className="py-2 pr-2 text-[#666666]">
                                Delivery &amp; taxes
                              </td>
                              <td className="py-2 pr-2 text-[#666666]">
                                {expense.feeSplitMode === 'equal'
                                  ? 'Split equally'
                                  : 'Split proportionally'}
                              </td>
                              <td className="font-mono-nums py-2 text-right font-medium text-[#111111]">
                                {formatINR(expense.feePaise ?? 0)}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#666666]">
                      {Object.entries(consumption).map(([memberId, paise]) => {
                        const name =
                          memberById.get(memberId)?.name ?? 'Unknown';
                        const weightSuffix =
                          expense.splitMethod === 'shares' &&
                          expense.splitWeights?.[memberId]
                            ? ` (${expense.splitWeights[memberId]}x)`
                            : '';
                        return (
                          <span key={memberId}>
                            {name}
                            {weightSuffix}:{' '}
                            <strong className="font-mono-nums font-medium text-[#111111]">
                              {formatINR(paise)}
                            </strong>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
