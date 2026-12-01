import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { formatINR } from '../lib/money.ts';
import { getPendingSettlementsForPair } from '../lib/simplify.ts';
import { isValidUpiId } from '../lib/upi.ts';
import type {
  Member,
  MemberBalance,
  Settlement,
  Transfer,
} from '../types/ledger.ts';
import { MemberAvatar } from './MemberAvatar.tsx';

interface BalanceSummaryProps {
  members: Member[];
  viewerId: string;
  isPreviewOnly: boolean;
  balances: MemberBalance[];
  transfers: Transfer[];
  settlements: Settlement[];
  totalGroupSpendPaise: number;
  onOpenPayModal: (transfer: Transfer) => void;
  onOpenReceiveModal: (transfer: Transfer) => void;
  onOpenNudgeModal: (transfer: Transfer) => void;
  onConfirmPending: (settlementId: string) => void;
  onRejectPending: (settlementId: string, reason?: string) => void;
  onUpdateMemberUpi: (memberId: string, upiId: string) => Promise<void> | void;
  onCopyWhatsApp: () => void;
  copiedWhatsApp: boolean;
}

function formatShortTime(iso: string): string {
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

export function BalanceSummary({
  members,
  viewerId,
  isPreviewOnly,
  balances,
  transfers,
  settlements,
  totalGroupSpendPaise,
  onOpenPayModal,
  onOpenReceiveModal,
  onOpenNudgeModal,
  onConfirmPending,
  onRejectPending,
  onUpdateMemberUpi,
  onCopyWhatsApp,
  copiedWhatsApp,
}: BalanceSummaryProps) {
  const [showAllGroup, setShowAllGroup] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [addingUpi, setAddingUpi] = useState(false);
  const [upiInput, setUpiInput] = useState('');
  const [upiError, setUpiError] = useState<string | null>(null);

  const memberById = new Map<string, Member>(members.map((m) => [m.id, m]));
  const viewerMember = memberById.get(viewerId);
  const viewerBalance = balances.find((b) => b.memberId === viewerId);
  const netPaise = viewerBalance?.netPaise ?? 0;

  const viewerTransfers = transfers.filter(
    (t) => t.fromMemberId === viewerId || t.toMemberId === viewerId
  );
  const otherTransfers = transfers.filter(
    (t) => t.fromMemberId !== viewerId && t.toMemberId !== viewerId
  );

  const viewerName = viewerMember?.name ?? 'You';
  const showCreditorUpiPrompt =
    !isPreviewOnly && netPaise > 0 && !viewerMember?.upiId;

  const statusLabel =
    netPaise > 0
      ? 'Owed to you'
      : netPaise < 0
      ? 'You owe'
      : 'All squared up';

  const statusToneClass =
    netPaise > 0
      ? 'text-[#4ADE80]'
      : netPaise < 0
      ? 'text-[#F87171]'
      : 'text-[#A3A3A3]';

  const handleSaveCreditorUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = upiInput.trim();
    if (!cleaned) {
      setUpiError('Enter your UPI ID (e.g., name@okicici).');
      return;
    }
    if (!isValidUpiId(cleaned)) {
      setUpiError('Invalid UPI ID format. Expected e.g., kabir@okicici.');
      return;
    }
    setUpiError(null);
    await onUpdateMemberUpi(viewerId, cleaned);
    setAddingUpi(false);
    setUpiInput('');
  };

  return (
    <section aria-label="Balance overview" className="space-y-4">
      {/* Hero Net Balance Card (Obsidian Focal Anchor) */}
      <div className="rounded-2xl bg-[#111111] p-5 text-[#FAFAF9]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MemberAvatar
                name={viewerName}
                avatarUrl={viewerMember?.avatarUrl}
                memberId={viewerMember?.id}
                size="xs"
                tone="light"
              />
              <p className="inline-flex items-center gap-1.5 text-xs font-medium tracking-[0.01em] text-[#D4D4D4]">
                <span>{viewerName}</span>
                <span aria-hidden="true">·</span>
                <span className={`inline-flex items-center gap-1 ${statusToneClass}`}>
                  {netPaise > 0 ? (
                    <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : netPaise < 0 ? (
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{statusLabel}</span>
                </span>
              </p>
            </div>
            <p
              data-testid="viewer-net-balance"
              className="font-mono-nums mt-2 text-3xl font-semibold tracking-tight text-white sm:text-[34px]"
            >
              {netPaise === 0 ? '₹0' : formatINR(Math.abs(netPaise))}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p className="text-xs text-[#A3A3A3]">Group total</p>
            <p className="font-mono-nums mt-1 text-sm font-medium text-[#FAFAF9]">
              {formatINR(totalGroupSpendPaise)}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-white/12 pt-3 text-xs text-[#A3A3A3]">
          <span>
            Paid{' '}
            <strong className="font-mono-nums font-medium text-[#FAFAF9]">
              {formatINR(viewerBalance?.totalPaidPaise ?? 0)}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Share{' '}
            <strong className="font-mono-nums font-medium text-[#FAFAF9]">
              {formatINR(viewerBalance?.totalConsumedPaise ?? 0)}
            </strong>
          </span>
          {(viewerBalance?.settlementsPaidPaise ?? 0) > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Settled out{' '}
                <strong className="font-mono-nums font-medium text-[#FAFAF9]">
                  {formatINR(viewerBalance?.settlementsPaidPaise ?? 0)}
                </strong>
              </span>
            </>
          )}
          {(viewerBalance?.settlementsReceivedPaise ?? 0) > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Received{' '}
                <strong className="font-mono-nums font-medium text-[#FAFAF9]">
                  {formatINR(viewerBalance?.settlementsReceivedPaise ?? 0)}
                </strong>
              </span>
            </>
          )}
        </div>

        {showCreditorUpiPrompt && (
          <div className="mt-3.5 border-t border-white/12 pt-3">
            {addingUpi ? (
              <form onSubmit={handleSaveCreditorUpi} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    autoFocus
                    value={upiInput}
                    onChange={(e) => {
                      setUpiError(null);
                      setUpiInput(e.target.value);
                    }}
                    placeholder="yourname@okicici"
                    aria-label="Your UPI ID"
                    className="font-mono-nums min-h-[40px] flex-1 rounded-xl border border-white/20 bg-white/10 px-3 text-xs text-white placeholder:text-[#A3A3A3] focus:border-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-white px-3.5 text-xs font-semibold text-[#111111] hover:bg-[#EAEAEA]"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingUpi(false);
                      setUpiError(null);
                    }}
                    className="min-h-[40px] rounded-xl px-2.5 text-xs text-[#D4D4D4] hover:text-white"
                  >
                    Cancel
                  </button>
                </div>
                {upiError && (
                  <p role="alert" className="text-xs text-[#F87171]">
                    {upiError}
                  </p>
                )}
              </form>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-[#D4D4D4]">
                  Add your UPI ID so friends can pay you in 1 tap.
                </p>
                <button
                  type="button"
                  onClick={() => setAddingUpi(true)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-white/25"
                >
                  <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add UPI</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Who Pays Whom Card */}
      <div className="rounded-2xl border border-[#E7E5DF] bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-[#E7E5DF] px-4 py-3.5">
          <h2 className="text-sm font-semibold text-[#111111]">
            Who Pays Whom
          </h2>
          <button
            type="button"
            onClick={onCopyWhatsApp}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F6F6F3] px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:bg-[#ECEAE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            {copiedWhatsApp ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>Copied summary</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                <span>WhatsApp Summary</span>
              </>
            )}
          </button>
        </div>

        {transfers.length === 0 ? (
          <div className="px-4 py-6 text-center">
            <p className="text-sm font-medium text-[#111111]">
              All members are squared up
            </p>
            <p className="mt-1 text-xs text-[#666666]">
              No pending transfers right now.
            </p>
          </div>
        ) : (
          <div>
            {viewerTransfers.length > 0 ? (
              <ul className="divide-y divide-[#E7E5DF]">
                {viewerTransfers.map((transfer) => {
                  const isViewerDebtor = transfer.fromMemberId === viewerId;
                  const fromName =
                    memberById.get(transfer.fromMemberId)?.name ?? 'Unknown';
                  const toName =
                    memberById.get(transfer.toMemberId)?.name ?? 'Unknown';
                  const pairKey = `${transfer.fromMemberId}-${transfer.toMemberId}`;

                  const { items: pendingItems, totalPendingPaise } =
                    getPendingSettlementsForPair(
                      settlements,
                      transfer.fromMemberId,
                      transfer.toMemberId
                    );
                  const unpendingPaise = Math.max(
                    0,
                    transfer.amountPaise - totalPendingPaise
                  );

                  return (
                    <li key={pairKey} className="space-y-3 px-4 py-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-sm font-medium text-[#111111]">
                            {isViewerDebtor ? (
                              <>
                                <span className="font-semibold">You</span>
                                <ArrowRight
                                  className="h-3.5 w-3.5 shrink-0 text-[#666666]"
                                  aria-hidden="true"
                                />
                                <span className="truncate font-semibold">
                                  {toName}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="truncate font-semibold">
                                  {fromName}
                                </span>
                                <ArrowRight
                                  className="h-3.5 w-3.5 shrink-0 text-[#666666]"
                                  aria-hidden="true"
                                />
                                <span className="font-semibold">You</span>
                              </>
                            )}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                            <p
                              className={`font-mono-nums text-sm font-semibold ${
                                isViewerDebtor
                                  ? 'text-[#B91C1C]'
                                  : 'text-[#15803D]'
                              }`}
                            >
                              {formatINR(transfer.amountPaise)}
                            </p>
                            {totalPendingPaise > 0 && unpendingPaise > 0 && (
                              <span className="font-mono-nums text-[11px] text-[#666666]">
                                ({formatINR(unpendingPaise)} remaining)
                              </span>
                            )}
                          </div>
                        </div>

                        {!isPreviewOnly ? (
                          isViewerDebtor ? (
                            unpendingPaise > 0 ? (
                              <button
                                type="button"
                                onClick={() => onOpenPayModal(transfer)}
                                aria-label={`Pay ${toName} ${formatINR(
                                  unpendingPaise
                                )}`}
                                className="min-h-[44px] shrink-0 whitespace-nowrap rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
                              >
                                {totalPendingPaise > 0
                                  ? `Pay ${formatINR(unpendingPaise)}`
                                  : 'Pay'}
                              </button>
                            ) : (
                              <span className="shrink-0 text-xs font-medium text-[#B45309]">
                                Pending confirmation
                              </span>
                            )
                          ) : unpendingPaise > 0 ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenNudgeModal(transfer)}
                                aria-label={`Nudge ${fromName} on WhatsApp`}
                                className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F6F6F3] px-3 py-2 text-xs font-medium text-[#111111] transition-colors hover:bg-[#ECEAE4]"
                              >
                                <BellRing
                                  className="h-3.5 w-3.5 text-[#666666]"
                                  aria-hidden="true"
                                />
                                <span>Nudge</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => onOpenReceiveModal(transfer)}
                                aria-label={`Mark ${formatINR(
                                  unpendingPaise
                                )} received from ${fromName}`}
                                className="min-h-[44px] whitespace-nowrap rounded-xl border border-[#E7E5DF] bg-white px-3.5 py-2 text-xs font-semibold text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#111111] hover:text-white"
                              >
                                Received
                              </button>
                            </div>
                          ) : (
                            <span className="shrink-0 text-xs font-medium text-[#B45309]">
                              Verify below
                            </span>
                          )
                        ) : (
                          <span className="shrink-0 text-xs text-[#666666]">
                            Preview only
                          </span>
                        )}
                      </div>

                      {/* Pending Verification Items (Soft tint, no double border) */}
                      {pendingItems.length > 0 && (
                        <div className="space-y-2 border-t border-[#E7E5DF] pt-3">
                          {pendingItems.map((pending) => {
                            const isRejecting = rejectingId === pending.id;
                            const methodLabel =
                              pending.method === 'upi' ? 'UPI' : 'Cash';
                            const timeLabel = formatShortTime(
                              pending.createdAt
                            );

                            return (
                              <div
                                key={pending.id}
                                className="space-y-2.5 rounded-xl bg-[#FEF7E0] px-3.5 py-3 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-medium text-[#92400E]">
                                      {isViewerDebtor ? (
                                        <>
                                          You marked{' '}
                                          <span className="font-mono-nums font-semibold">
                                            {formatINR(pending.amountPaise)}
                                          </span>{' '}
                                          paid · awaiting {toName}
                                        </>
                                      ) : (
                                        <>
                                          {fromName} marked{' '}
                                          <span className="font-mono-nums font-semibold">
                                            {formatINR(pending.amountPaise)}
                                          </span>{' '}
                                          paid
                                        </>
                                      )}
                                    </p>
                                    <p className="mt-0.5 text-[11px] text-[#666666]">
                                      <span>{methodLabel}</span>
                                      {pending.referenceNote && (
                                        <>
                                          <span aria-hidden="true"> · </span>
                                          <span className="font-mono-nums text-[#111111]">
                                            Ref: {pending.referenceNote}
                                          </span>
                                        </>
                                      )}
                                      {timeLabel && (
                                        <>
                                          <span aria-hidden="true"> · </span>
                                          <span className="font-mono-nums">
                                            {timeLabel}
                                          </span>
                                        </>
                                      )}
                                    </p>
                                  </div>

                                  {!isViewerDebtor &&
                                    !isPreviewOnly &&
                                    !isRejecting && (
                                      <div className="flex shrink-0 items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onConfirmPending(pending.id)
                                          }
                                          aria-label={`Confirm ${formatINR(
                                            pending.amountPaise
                                          )} from ${fromName}`}
                                          className="min-h-[40px] rounded-xl bg-[#15803D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#166534]"
                                        >
                                          Confirm{' '}
                                          {formatINR(pending.amountPaise)}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setRejectingId(pending.id);
                                            setRejectReason('');
                                          }}
                                          aria-label={`Not received ${formatINR(
                                            pending.amountPaise
                                          )} from ${fromName}`}
                                          className="min-h-[40px] rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2]/40"
                                        >
                                          Not received
                                        </button>
                                      </div>
                                    )}
                                </div>

                                {isRejecting && !isViewerDebtor && !isPreviewOnly && (
                                  <div className="space-y-2 border-t border-[#92400E]/15 pt-2.5">
                                    <input
                                      type="text"
                                      value={rejectReason}
                                      onChange={(e) =>
                                        setRejectReason(e.target.value)
                                      }
                                      placeholder="Optional reason (e.g., Still pending in bank)"
                                      aria-label="Reason payment was not received"
                                      className="min-h-[40px] w-full rounded-xl bg-white px-3 py-1.5 text-xs text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-1 focus:ring-[#111111]"
                                    />
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setRejectingId(null);
                                          setRejectReason('');
                                        }}
                                        className="min-h-[38px] rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111111]"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onRejectPending(
                                            pending.id,
                                            rejectReason.trim() || undefined
                                          );
                                          setRejectingId(null);
                                          setRejectReason('');
                                        }}
                                        className="min-h-[38px] rounded-xl bg-[#B91C1C] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#991B1B]"
                                      >
                                        Mark Not Received
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="px-4 py-3.5 text-xs text-[#666666]">
                You have no pending transfers.
              </div>
            )}

            {/* Read-only bystander list: NO settle button on other members' transfers */}
            {otherTransfers.length > 0 && (
              <div className="border-t border-[#E7E5DF]">
                <button
                  type="button"
                  onClick={() => setShowAllGroup((prev) => !prev)}
                  aria-expanded={showAllGroup}
                  className="flex min-h-[44px] w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#111111]"
                >
                  <span>
                    All group settlements ({otherTransfers.length} other{' '}
                    {otherTransfers.length === 1 ? 'transfer' : 'transfers'})
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-150 ${
                      showAllGroup ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {showAllGroup && (
                  <ul className="divide-y divide-[#E7E5DF] border-t border-[#E7E5DF] bg-[#F6F6F3]/70">
                    {otherTransfers.map((transfer) => {
                      const fromName =
                        memberById.get(transfer.fromMemberId)?.name ??
                        'Unknown';
                      const toName =
                        memberById.get(transfer.toMemberId)?.name ?? 'Unknown';
                      const { totalPendingPaise } =
                        getPendingSettlementsForPair(
                          settlements,
                          transfer.fromMemberId,
                          transfer.toMemberId
                        );

                      return (
                        <li
                          key={`${transfer.fromMemberId}-${transfer.toMemberId}`}
                          className="flex items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="flex min-w-0 items-center gap-1.5 text-xs text-[#111111]">
                            <span className="truncate font-medium">
                              {fromName}
                            </span>
                            <ArrowRight
                              className="h-3 w-3 shrink-0 text-[#666666]"
                              aria-hidden="true"
                            />
                            <span className="truncate font-medium">
                              {toName}
                            </span>
                            {totalPendingPaise > 0 && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className="text-[#CCCCCC]"
                                >
                                  ·
                                </span>
                                <span className="shrink-0 text-[11px] font-medium text-[#B45309]">
                                  Pending confirmation
                                </span>
                              </>
                            )}
                          </div>
                          <span className="font-mono-nums shrink-0 text-xs font-semibold text-[#111111]">
                            {formatINR(transfer.amountPaise)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
