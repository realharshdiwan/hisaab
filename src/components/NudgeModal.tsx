import { Check, Copy, ExternalLink, Pencil, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatINR } from '../lib/money.ts';
import {
  buildWhatsAppNudgeText,
  buildWhatsAppUrl,
  isValidUpiId,
} from '../lib/upi.ts';
import type { Member } from '../types/ledger.ts';

interface NudgeModalProps {
  roomId: string;
  roomName: string;
  fromMember: Member;
  toMember: Member;
  amountPaise: number;
  onClose: () => void;
  onUpdateMemberUpi: (memberId: string, upiId: string) => Promise<void> | void;
  onRecordNudge: () => Promise<void> | void;
}

function getShareRoomUrl(roomId: string): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  return url.toString();
}

export function NudgeModal({
  roomId,
  roomName,
  fromMember,
  toMember,
  amountPaise,
  onClose,
  onUpdateMemberUpi,
  onRecordNudge,
}: NudgeModalProps) {
  const roomUrl = getShareRoomUrl(roomId);
  const [message, setMessage] = useState(() =>
    buildWhatsAppNudgeText({
      roomName,
      debtorName: fromMember.name,
      creditorName: toMember.name,
      creditorUpiId: toMember.upiId,
      amountPaise,
      roomUrl,
    })
  );
  const [editingUpi, setEditingUpi] = useState(!toMember.upiId);
  const [upiDraft, setUpiDraft] = useState(toMember.upiId ?? '');
  const [upiError, setUpiError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [recorded, setRecorded] = useState(false);

  useEffect(() => {
    setMessage(
      buildWhatsAppNudgeText({
        roomName,
        debtorName: fromMember.name,
        creditorName: toMember.name,
        creditorUpiId: toMember.upiId,
        amountPaise,
        roomUrl,
      })
    );
    setUpiDraft(toMember.upiId ?? '');
    if (toMember.upiId) {
      setEditingUpi(false);
    }
  }, [
    roomName,
    fromMember.name,
    toMember.name,
    toMember.upiId,
    amountPaise,
    roomUrl,
  ]);

  const handleSaveUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = upiDraft.trim();
    if (!cleaned) {
      setUpiError('Enter your UPI ID so it can be included in the reminder.');
      return;
    }
    if (!isValidUpiId(cleaned)) {
      setUpiError('Invalid UPI ID format. Expected e.g., name@okicici.');
      return;
    }
    setUpiError(null);
    await onUpdateMemberUpi(toMember.id, cleaned);
    setEditingUpi(false);
  };

  const triggerRecordOnce = () => {
    if (recorded) return;
    setRecorded(true);
    void onRecordNudge();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      // Clipboard fallback ignored
    }
    setCopied(true);
    triggerRecordOnce();
    window.setTimeout(() => setCopied(false), 2000);
  };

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
        aria-labelledby="nudge-modal-title"
        className="animate-sheet-up flex max-h-[92vh] w-full max-w-[480px] flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-2xl"
      >
        <div className="pt-2.5 sm:hidden" aria-hidden="true">
          <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3CB]" />
        </div>

        <div className="flex items-center justify-between border-b border-[#E7E5DF] px-5 py-3.5">
          <h2
            id="nudge-modal-title"
            className="text-base font-semibold text-[#111111]"
          >
            Nudge {fromMember.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close nudge modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#666666] transition-colors hover:bg-[#F6F6F3] hover:text-[#111111]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="flex items-center justify-between rounded-2xl bg-[#F6F6F3] px-4 py-3">
            <div>
              <p className="text-xs font-semibold text-[#111111]">
                {fromMember.name} → You
              </p>
              <p className="text-[11px] text-[#666666]">
                Pending reminder for {roomName}
              </p>
            </div>
            <span className="font-mono-nums text-base font-semibold text-[#15803D]">
              {formatINR(amountPaise)}
            </span>
          </div>

          {editingUpi ? (
            <form
              onSubmit={handleSaveUpi}
              className="space-y-2.5 rounded-2xl bg-[#F6F6F3] p-4"
            >
              <div>
                <label
                  htmlFor="nudge-upi-input"
                  className="block text-xs font-medium text-[#111111]"
                >
                  {toMember.upiId
                    ? 'Update your UPI ID'
                    : 'Add your UPI ID to include it in the message'}
                </label>
                <div className="mt-2 flex gap-2">
                  <input
                    id="nudge-upi-input"
                    type="text"
                    placeholder="e.g., name@okicici"
                    value={upiDraft}
                    onChange={(e) => {
                      setUpiError(null);
                      setUpiDraft(e.target.value);
                    }}
                    className="font-mono-nums min-h-[44px] flex-1 rounded-xl bg-white px-3.5 py-2 text-xs text-[#111111] placeholder:text-[#999999] focus:outline-none focus:ring-2 focus:ring-[#111111]"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] shrink-0 rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-white hover:bg-[#262626]"
                  >
                    Save
                  </button>
                  {toMember.upiId && (
                    <button
                      type="button"
                      onClick={() => {
                        setUpiDraft(toMember.upiId ?? '');
                        setUpiError(null);
                        setEditingUpi(false);
                      }}
                      className="min-h-[44px] shrink-0 rounded-xl bg-white px-3 py-2 text-xs font-medium text-[#666666]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
              {upiError && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {upiError}
                </p>
              )}
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#F6F6F3] px-4 py-3">
              <div className="min-w-0">
                <p className="text-[11px] text-[#666666]">Your UPI ID</p>
                <p className="font-mono-nums truncate text-xs font-semibold text-[#111111]">
                  {toMember.upiId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUpi(true)}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#ECEAE4]"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>Edit UPI</span>
              </button>
            </div>
          )}

          <div>
            <label
              htmlFor="nudge-message-input"
              className="block text-xs font-medium text-[#666666]"
            >
              WhatsApp reminder message
            </label>
            <textarea
              id="nudge-message-input"
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="mt-1.5 w-full rounded-2xl bg-[#F6F6F3] p-3.5 text-xs leading-relaxed text-[#111111] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#111111]"
            />
          </div>
        </div>

        <div className="space-y-2 border-t border-[#E7E5DF] bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <a
            href={buildWhatsAppUrl(message)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={triggerRecordOnce}
            data-testid="whatsapp-nudge-link"
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#111111] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#262626]"
          >
            <span>Open in WhatsApp</span>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={handleCopy}
            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#F6F6F3] px-4 py-2 text-xs font-semibold text-[#111111] hover:bg-[#ECEAE4]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                <span>Copied &amp; logged nudge</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
                <span>Copy Message</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
