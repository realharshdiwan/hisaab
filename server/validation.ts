import { z } from 'zod';
import { isValidAvatarUrl } from '../src/lib/avatar.ts';
import { isValidUpiId } from '../src/lib/upi.ts';
import type { GroupType } from '../src/types/ledger.ts';

const id = z.string().trim().min(1).max(64);
const memberName = z.string().trim().min(1).max(40);
const roomName = z.string().trim().min(1).max(60);
const pin = z
  .string()
  .trim()
  .regex(/^\d{4}$/, 'PIN must be exactly 4 digits.');
const paise = z.number().int().positive().max(100_000_000_000);
const upiId = z
  .string()
  .trim()
  .max(120)
  .refine((value) => value === '' || isValidUpiId(value), 'Invalid UPI ID.');
const avatarUrl = z
  .string()
  .max(100_000)
  .refine(
    (value) => value === '' || isValidAvatarUrl(value),
    'Invalid or oversized profile photo.'
  );

const groupTypeSchema = z.enum(['flat', 'trip', 'circle', 'dinner']);
const settlementMethod = z.enum(['upi', 'cash']);

const memberInput = z.object({
  id: id.optional(),
  name: memberName,
  upiId: upiId.optional(),
  avatarUrl: avatarUrl.optional(),
  pin,
});

export const createRoomSchema = z.object({
  name: roomName,
  groupType: groupTypeSchema.default('circle'),
  members: z.array(memberInput).min(2).max(12),
});

export const expenseInputSchema = z.object({
  id: id.optional(),
  title: z.string().trim().min(1).max(100),
  mode: z.enum(['quick', 'itemized']),
  splitMethod: z.enum(['equal', 'exact', 'shares']).optional(),
  totalPaise: paise,
  paidBy: id,
  sharedBy: z.array(id).min(1).max(12),
  customSplitsPaise: z
    .record(z.string().max(64), z.number().int().nonnegative())
    .optional(),
  splitWeights: z
    .record(z.string().max(64), z.number().int().nonnegative())
    .optional(),
  lineItems: z
    .array(
      z.object({
        id: id.optional(),
        name: z.string().trim().min(1).max(80),
        amountPaise: paise,
        sharedBy: z.array(id).min(1).max(12),
      })
    )
    .max(50)
    .optional(),
  feePaise: z.number().int().nonnegative().max(10_000_000_000).optional(),
  feeSplitMode: z.enum(['proportional', 'equal']).optional(),
});

const actionBase = {
  actorId: id,
  seatToken: z.string().trim().max(128).optional(),
  pin: pin.optional(),
};

export const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('expense:upsert'),
    ...actionBase,
    expense: expenseInputSchema,
  }),
  z.object({
    type: z.literal('expense:delete'),
    ...actionBase,
    expenseId: id,
  }),
  z.object({
    type: z.literal('settlement:initiate'),
    ...actionBase,
    fromMemberId: id,
    toMemberId: id,
    amountPaise: paise,
    method: settlementMethod,
    referenceNote: z.string().trim().max(200).optional(),
  }),
  z.object({
    type: z.literal('settlement:direct_receive'),
    ...actionBase,
    fromMemberId: id,
    toMemberId: id,
    amountPaise: paise,
    method: settlementMethod,
    referenceNote: z.string().trim().max(200).optional(),
  }),
  z.object({
    type: z.literal('settlement:confirm'),
    ...actionBase,
    settlementId: id,
  }),
  z.object({
    type: z.literal('settlement:reject'),
    ...actionBase,
    settlementId: id,
    reason: z.string().trim().max(200).optional(),
  }),
  z.object({
    type: z.literal('settlement:nudge'),
    ...actionBase,
    fromMemberId: id,
    toMemberId: id,
    amountPaise: paise,
  }),
  z.object({
    type: z.literal('member:update_upi'),
    ...actionBase,
    memberId: id,
    upiId,
  }),
  z.object({
    type: z.literal('member:update_avatar'),
    ...actionBase,
    memberId: id,
    avatarUrl: avatarUrl.optional(),
  }),
  z.object({
    type: z.literal('member:set_pin'),
    ...actionBase,
    currentPin: pin.optional(),
    memberId: id,
    newPin: pin,
  }),
  z.object({
    type: z.literal('room:update'),
    ...actionBase,
    name: roomName,
    groupType: groupTypeSchema,
    members: z
      .array(
        z.object({
          id,
          name: memberName,
          upiId: upiId.optional(),
          avatarUrl: avatarUrl.optional(),
          hasPin: z.boolean().optional(),
        })
      )
      .min(2)
      .max(12),
    newMemberPins: z.record(z.string().max(64), pin).optional(),
  }),
]);

export const verifyPinSchema = z.object({
  memberId: id,
  pin,
  inviteKey: z.string().trim().min(16).max(128),
});

export const logoutSchema = z.object({
  seatToken: z.string().trim().min(16).max(128),
});

export function zodErrorMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request.';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}

export function parseGroupType(value: unknown): GroupType {
  const parsed = groupTypeSchema.safeParse(value);
  return parsed.success ? parsed.data : 'circle';
}
