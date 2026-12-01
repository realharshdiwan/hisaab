import type { Member, Room, Transfer } from '../types/ledger.ts';
import { formatINR, paiseToRupeesDecimal } from './money.ts';

const UPI_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9]{2,64}$/;

export function isValidUpiId(upiId: string): boolean {
  return UPI_REGEX.test(upiId.trim());
}

export interface UpiUriParams {
  upiId: string;
  payeeName: string;
  amountPaise: number;
  note: string;
}

/**
 * Builds an NPCI-compliant universal UPI intent URI (works with GPay, PhonePe, Paytm, BHIM, CRED).
 */
export type UpiAppTarget = 'generic' | 'gpay' | 'phonepe' | 'paytm' | 'bhim';

export function buildUpiUri({
  upiId,
  payeeName,
  amountPaise,
  note,
}: UpiUriParams): string {
  const pa = upiId.trim();
  const pn = encodeURIComponent(payeeName.trim());
  const am = paiseToRupeesDecimal(amountPaise);
  const tn = encodeURIComponent(note.trim());
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}

export function buildUpiAppUri(
  app: UpiAppTarget,
  params: UpiUriParams
): string {
  const pa = params.upiId.trim();
  const pn = encodeURIComponent(params.payeeName.trim());
  const am = paiseToRupeesDecimal(params.amountPaise);
  const tn = encodeURIComponent(params.note.trim());
  const query = `pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;

  switch (app) {
    case 'gpay':
      return `tez://upi/pay?${query}`;
    case 'phonepe':
      return `phonepe://pay?${query}`;
    case 'paytm':
      return `paytmmp://pay?${query}`;
    case 'bhim':
      return `bhim://upi/pay?${query}`;
    case 'generic':
    default:
      return `upi://pay?${query}`;
  }
}

/**
 * Generates a clean, WhatsApp-ready summary of current simplified balances.
 */
export function formatWhatsAppSummary(
  room: Room,
  transfers: Transfer[]
): string {
  const memberById = new Map<string, Member>(
    room.members.map((m) => [m.id, m])
  );

  const totalSpendPaise = room.expenses.reduce(
    (sum, exp) => sum + exp.totalPaise,
    0
  );

  const lines: string[] = [
    `*${room.name} — Hisaab Summary*`,
    `Total expenses logged: ${formatINR(totalSpendPaise)} (${room.expenses.length} ${
      room.expenses.length === 1 ? 'entry' : 'entries'
    })`,
    '',
  ];

  if (transfers.length === 0) {
    lines.push('All members are squared up. Zero pending UPI transfers.');
    return lines.join('\n');
  }

  lines.push('*Pending Settlements:*');
  for (const t of transfers) {
    const fromName = memberById.get(t.fromMemberId)?.name ?? 'Unknown';
    const toMember = memberById.get(t.toMemberId);
    const toName = toMember?.name ?? 'Unknown';
    const upiSuffix = toMember?.upiId ? ` (${toMember.upiId})` : '';
    lines.push(
      `• ${fromName} → ${toName}: *${formatINR(t.amountPaise)}*${upiSuffix}`
    );
  }

  lines.push('');
  lines.push('Pay via GPay, PhonePe, Paytm, BHIM, or CRED.');

  return lines.join('\n');
}

export function buildWhatsAppNudgeText(params: {
  roomName: string;
  debtorName: string;
  creditorName: string;
  creditorUpiId?: string;
  amountPaise: number;
  roomUrl?: string;
}): string {
  const parts = [
    `Hey ${params.debtorName}, quick Hisaab reminder for ${params.roomName} — ${formatINR(
      params.amountPaise
    )} is pending towards ${params.creditorName}.`,
  ];
  if (params.creditorUpiId) {
    parts.push(`UPI ID: ${params.creditorUpiId}`);
  }
  if (params.roomUrl) {
    parts.push(`Mark paid here: ${params.roomUrl}`);
  }
  return parts.join('\n');
}

export function buildWhatsAppUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
