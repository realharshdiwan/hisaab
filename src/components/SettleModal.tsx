import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Pencil,
  QrCode,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { formatINR, paiseToInputString, rupeesToPaise } from '../lib/money.ts';
import {
  buildUpiAppUri,
  buildUpiUri,
  isValidUpiId,
  type UpiAppTarget,
} from '../lib/upi.ts';
import type { Member, SettlementMethod, Transfer } from '../types/ledger.ts';
import { UpiQrCode } from './UpiQrCode.tsx';

interface SettleModalProps {
  mode: 'pay' | 'receive';
  roomName: string;
  transfer: Transfer;
  maxAllowablePaise: number;
  fromMember: Member;
  toMember: Member;
  onClose: () => void;
  onUpdateMemberUpi: (memberId: string, upiId: string) => void;
  onSubmitSettlement: (payload: {
    amountPaise: number;
    method: SettlementMethod;
    referenceNote?: string;
  }) => void;
}

const DIRECT_UPI_APPS: Array<{ id: UpiAppTarget; label: string }> = [
  { id: 'gpay', label: 'GPay' },
  { id: 'phonepe', label: 'PhonePe' },
  { id: 'paytm', label: 'Paytm' },
  { id: 'bhim', label: 'BHIM' },
];

export function SettleModal({
  mode,
  roomName,
  maxAllowablePaise,
  fromMember,
  toMember,
  onClose,
  onUpdateMemberUpi,
  onSubmitSettlement,
}: SettleModalProps) {
  const [amountStr, setAmountStr] = useState(
    paiseToInputString(maxAllowablePaise)
  );
  const [receiveMethod, setReceiveMethod] = useState<SettlementMethod>('upi');
  const [referenceNote, setReferenceNote] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);

  const [editingUpi, setEditingUpi] = useState(!toMember.upiId);
  const [upiDraft, setUpiDraft] = useState(toMember.upiId ?? '');
  const [upiError, setUpiError] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [showQrFallback, setShowQrFallback] = useState(false);
  const [launchedApp, setLaunchedApp] = useState<string | null>(null);

  const savedUpi = toMember.upiId?.trim() ?? '';
  const hasValidSavedUpi = Boolean(savedUpi && isValidUpiId(savedUpi));

  const parsedAmountPaise = rupeesToPaise(amountStr);
  const isAmountValid =
    parsedAmountPaise > 0 && parsedAmountPaise <= maxAllowablePaise;

  const upiParams =
    mode === 'pay' && hasValidSavedUpi && isAmountValid
      ? {
          upiId: savedUpi,
          payeeName: toMember.name,
          amountPaise: parsedAmountPaise,
          note: `Hisaab ${roomName}`,
        }
      : null;

  const upiUri = upiParams ? buildUpiUri(upiParams) : '';

  const handleSaveUpi = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = upiDraft.trim();
    if (!cleaned) {
      setUpiError('Enter a UPI ID like name@okicici or 9876543210@ybl.');
      return;
    }
    if (!isValidUpiId(cleaned)) {
      setUpiError(
        'Invalid UPI ID format. Expected something like arjun@okicici.'
      );
      return;
    }
    setUpiError(null);
    onUpdateMemberUpi(toMember.id, cleaned);
    setEditingUpi(false);
  };

  const handleCopyUpi = async () => {
    if (!savedUpi) return;
    try {
      await navigator.clipboard.writeText(savedUpi);
      setCopiedUpi(true);
      window.setTimeout(() => setCopiedUpi(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSubmit = () => {
    if (parsedAmountPaise <= 0) {
      setAmountError('Enter an amount greater than ₹0.');
      return;
    }
    if (parsedAmountPaise > maxAllowablePaise) {
      setAmountError(
        `Amount cannot exceed remaining balance (${formatINR(
          maxAllowablePaise
        )}).`
      );
      return;
    }
    setAmountError(null);
    onSubmitSettlement({
      amountPaise: parsedAmountPaise,
      method:
        mode === 'receive'
          ? receiveMethod
          : hasValidSavedUpi
          ? 'upi'
          : 'cash',
      referenceNote: referenceNote.trim() || undefined,
    });
  };

  const halfPaise = Math.floor(maxAllowablePaise / 2);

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
        aria-labelledby="settle-modal-title"
        className="animate-sheet-up flex max-h-[92vh] w-full max-w-[480px] flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-2xl"
      >
        <div className="pt-2.5 sm:hidden" aria-hidden="true">
          <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3CB]" />
        </div>

        <div className="flex items-center justify-between border-b border-[#E7E5DF] px-5 py-3.5">
          <h2
            id="settle-modal-title"
            className="text-base font-semibold text-[#111111]"
          >
            {mode === 'receive'
              ? `Record Payment from ${fromMember.name}`
              : `Pay ${toMember.name}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settle modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Partial or Full Amount Input (surface fill, zero double border) */}
          <div className="rounded-2xl bg-[#F6F6F3] p-4">
            <label
              htmlFor="settle-amount-input"
              className="block text-xs font-medium text-[#666666]"
            >
              {fromMember.name} → {toMember.name} · up to{' '}
              <span className="font-mono-nums font-semibold text-[#111111]">
                {formatINR(maxAllowablePaise)}
              </span>
            </label>

            <div className="relative mt-2">
              <span className="font-mono-nums pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xl font-medium text-[#666666]">
                ₹
              </span>
              <input
                id="settle-amount-input"
                type="text"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => {
                  setAmountError(null);
                  setAmountStr(e.target.value);
                }}
                className="font-mono-nums min-h-[52px] w-full rounded-xl bg-white py-2.5 pl-9 pr-3 text-2xl font-semibold text-[#111111] focus:outline-none focus:ring-2 focus:ring-[#111111]"
              />
            </div>

            {maxAllowablePaise >= 200 && (
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAmountError(null);
                    setAmountStr(paiseToInputString(maxAllowablePaise));
                  }}
                  className="min-h-[36px] rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:bg-[#ECEAE4]"
                >
                  Full ({formatINR(maxAllowablePaise)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAmountError(null);
                    setAmountStr(paiseToInputString(halfPaise));
                  }}
                  className="min-h-[36px] rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:bg-[#ECEAE4]"
                >
                  Half ({formatINR(halfPaise)})
                </button>
              </div>
            )}

            {amountError && (
              <p
                role="alert"
                className="mt-2 text-xs font-medium text-[#B91C1C]"
              >
                {amountError}
              </p>
            )}
          </div>

          {mode === 'receive' ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#666666]">
                How did {fromMember.name} pay?
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(['upi', 'cash'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setReceiveMethod(m)}
                    aria-pressed={receiveMethod === m}
                    className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                      receiveMethod === m
                        ? 'bg-[#111111] text-white'
                        : 'bg-[#F6F6F3] text-[#111111] hover:bg-[#ECEAE4]'
                    }`}
                  >
                    {m === 'upi' ? 'UPI Transfer' : 'Cash'}
                  </button>
                ))}
              </div>
            </div>
          ) : editingUpi || !hasValidSavedUpi ? (
            <form
              onSubmit={handleSaveUpi}
              className="space-y-3 rounded-2xl bg-[#F6F6F3] p-4"
            >
              <div>
                <label
                  htmlFor="inline-upi-input"
                  className="block text-xs font-semibold text-[#111111]"
                >
                  {toMember.name}&rsquo;s UPI ID
                </label>
                <p className="mt-0.5 text-xs text-[#666666]">
                  Save {toMember.name}&rsquo;s UPI ID once to open GPay, PhonePe, Paytm, or BHIM with amount prefilled.
                </p>
                <input
                  id="inline-upi-input"
                  type="text"
                  placeholder="e.g., kabir@okicici or 9876543210@ybl"
                  value={upiDraft}
                  onChange={(e) => {
                    setUpiError(null);
                    setUpiDraft(e.target.value);
                  }}
                  className="font-mono-nums mt-2.5 min-h-[44px] w-full rounded-xl bg-white px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#111111]"
                />
              </div>

              {upiError && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {upiError}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="min-h-[44px] flex-1 rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-white hover:bg-[#262626]"
                >
                  Save UPI ID
                </button>
                {hasValidSavedUpi && (
                  <button
                    type="button"
                    onClick={() => {
                      setUpiDraft(savedUpi);
                      setUpiError(null);
                      setEditingUpi(false);
                    }}
                    className="min-h-[44px] rounded-xl bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#ECEAE4]"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="space-y-3.5">
              {/* Mobile App-First Payment App Redirect */}
              {upiParams && upiUri && (
                <>
                  <a
                    href={upiUri}
                    data-testid="upi-intent-link"
                    onClick={() => setLaunchedApp('UPI App')}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#111111] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#262626] active:scale-[0.99]"
                  >
                    <span>Pay {formatINR(parsedAmountPaise)} in UPI App</span>
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>

                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-[#666666]">
                      Or open directly in
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {DIRECT_UPI_APPS.map((app) => (
                        <a
                          key={app.id}
                          href={buildUpiAppUri(app.id, upiParams)}
                          onClick={() => setLaunchedApp(app.label)}
                          className="flex min-h-[42px] items-center justify-center rounded-xl bg-[#F6F6F3] px-2 py-1.5 text-xs font-semibold text-[#111111] transition-colors hover:bg-[#ECEAE4] active:scale-[0.98]"
                        >
                          {app.label}
                        </a>
                      ))}
                    </div>
                  </div>

                  {launchedApp && (
                    <p
                      role="status"
                      className="rounded-xl bg-[#DCFCE7]/70 px-3.5 py-2.5 text-xs font-medium text-[#15803D]"
                    >
                      Opening {launchedApp}. Tap &ldquo;I&rsquo;ve Paid{' '}
                      {formatINR(parsedAmountPaise)}&rdquo; below when you return.
                    </p>
                  )}
                </>
              )}

              {/* Compact UPI ID Row */}
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F6F6F3] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#666666]">
                    {toMember.name}&rsquo;s UPI ID
                  </p>
                  <p className="font-mono-nums truncate text-xs font-semibold text-[#111111]">
                    {savedUpi}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyUpi}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#ECEAE4]"
                  >
                    {copiedUpi ? (
                      <>
                        <Check
                          className="h-3.5 w-3.5 text-[#15803D]"
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy
                          className="h-3.5 w-3.5 text-[#666666]"
                          aria-hidden="true"
                        />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUpiDraft(savedUpi);
                      setEditingUpi(true);
                    }}
                    aria-label={`Edit ${toMember.name}'s UPI ID`}
                    className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl bg-white text-[#666666] hover:bg-[#ECEAE4] hover:text-[#111111]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Optional QR Code Fallback */}
              {upiUri && (
                <div className="border-t border-[#E7E5DF] pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowQrFallback((prev) => !prev)}
                    aria-expanded={showQrFallback}
                    className="flex min-h-[40px] w-full items-center justify-between text-xs font-medium text-[#666666] hover:text-[#111111]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Paying from another phone? Show QR</span>
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 transition-transform duration-150 ${
                        showQrFallback ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {showQrFallback && (
                    <div className="mt-2.5 flex flex-col items-center rounded-2xl bg-[#F6F6F3] p-4">
                      <UpiQrCode
                        value={upiUri}
                        size={152}
                        label={`UPI QR code to pay ${toMember.name} ${formatINR(
                          parsedAmountPaise
                        )}`}
                      />
                      <p className="mt-2 text-[11px] text-[#666666]">
                        Scan with GPay, PhonePe, Paytm, BHIM, or CRED
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional UTR / Note */}
          <div>
            <label
              htmlFor="settle-ref-note"
              className="block text-xs font-medium text-[#666666]"
            >
              {mode === 'receive'
                ? 'Reference / note (optional)'
                : `UPI ref / note for ${toMember.name} (optional)`}
            </label>
            <input
              id="settle-ref-note"
              type="text"
              placeholder="e.g., GPay UTR 4921 or Cash handed over"
              value={referenceNote}
              onChange={(e) => setReferenceNote(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-xl bg-[#F6F6F3] px-3.5 py-2 text-xs text-[#111111] placeholder:text-[#999999] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#111111]"
            />
          </div>
        </div>

        <div className="space-y-1.5 border-t border-[#E7E5DF] bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={handleSubmit}
            className={`min-h-[48px] w-full rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
              mode === 'receive'
                ? 'bg-[#15803D] text-white hover:bg-[#166534]'
                : 'border border-[#111111] bg-white text-[#111111] hover:bg-[#F6F6F3]'
            }`}
          >
            {mode === 'receive'
              ? isAmountValid
                ? `Mark ${formatINR(parsedAmountPaise)} Received`
                : 'Mark Received'
              : isAmountValid
              ? `I've Paid ${formatINR(parsedAmountPaise)}`
              : "I've Paid"}
          </button>
          <p className="text-center text-[11px] text-[#666666]">
            {mode === 'receive'
              ? `Clears immediately and updates ${fromMember.name}'s balance.`
              : `${toMember.name} will be asked to confirm receipt before the balance clears.`}
          </p>
        </div>
      </div>
    </div>
  );
}
