import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAvatarInitials,
  getEditorialAvatarTone,
  isValidAvatarUrl,
} from './avatar.ts';
import {
  buildGroupInviteMessage,
  generateSeatPin,
  getGroupTypeLabel,
} from './onboarding.ts';
import {
  computeExpenseConsumption,
  formatINR,
  rupeesToPaise,
  splitEquallyPaise,
  splitProportionalPaise,
} from './money.ts';
import { applyRoomAction } from './roomEngine.ts';
import { createSeedRoom } from './seed.ts';
import {
  calculateMemberBalances,
  getPendingSettlementsForPair,
  simplifyDebts,
} from './simplify.ts';
import {
  buildUpiAppUri,
  buildUpiUri,
  buildWhatsAppNudgeText,
  formatWhatsAppSummary,
  isValidUpiId,
} from './upi.ts';
import type { Expense, Member, Settlement } from '../types/ledger.ts';

test('rupeesToPaise converts decimal strings without floating-point drift', () => {
  assert.equal(rupeesToPaise('100.50'), 10050);
  assert.equal(rupeesToPaise('19.99'), 1999);
  assert.equal(rupeesToPaise('₹1,250.75'), 125075);
  assert.equal(rupeesToPaise('0.01'), 1);
  assert.equal(rupeesToPaise('42'), 4200);
  assert.equal(rupeesToPaise(''), 0);
});

test('splitEquallyPaise distributes remainder paise deterministically', () => {
  const shares = splitEquallyPaise(10000, ['a', 'b', 'c']);
  assert.deepEqual(shares, { a: 3334, b: 3333, c: 3333 });
  assert.equal(
    Object.values(shares).reduce((acc, v) => acc + v, 0),
    10000
  );
});

test('splitProportionalPaise allocates fees proportionally and sums strictly to total', () => {
  const shares = splitProportionalPaise(
    101,
    { arjun: 30000, rohan: 10000 },
    ['arjun', 'rohan']
  );
  assert.deepEqual(shares, { arjun: 76, rohan: 25 });
  assert.equal(shares.arjun + shares.rohan, 101);
});

test('computeExpenseConsumption handles itemized bills with proportional and equal fees', () => {
  const itemizedProp: Expense = {
    id: 'e1',
    roomId: 'r1',
    title: 'Blinkit Order',
    mode: 'itemized',
    totalPaise: 43000,
    paidBy: 'arjun',
    sharedBy: ['arjun', 'rohan'],
    lineItems: [
      { id: 'i1', name: 'Paneer', amountPaise: 30000, sharedBy: ['arjun'] },
      { id: 'i2', name: 'Curd', amountPaise: 10000, sharedBy: ['rohan'] },
    ],
    feePaise: 3000,
    feeSplitMode: 'proportional',
    createdAt: '2026-12-01T12:00:00.000Z',
    createdBy: 'arjun',
  };

  assert.deepEqual(computeExpenseConsumption(itemizedProp), {
    arjun: 32250,
    rohan: 10750,
  });

  assert.deepEqual(
    computeExpenseConsumption({ ...itemizedProp, feeSplitMode: 'equal' }),
    { arjun: 31500, rohan: 11500 }
  );
});

test('decoupled payer vs consumers and zero-sum net balances invariant', () => {
  const members: Member[] = [
    { id: 'arjun', name: 'Arjun' },
    { id: 'rohan', name: 'Rohan' },
    { id: 'kabir', name: 'Kabir' },
  ];
  const expenses: Expense[] = [
    {
      id: 'e1',
      roomId: 'r1',
      title: 'Snacks',
      mode: 'quick',
      totalPaise: 10001,
      paidBy: 'kabir',
      sharedBy: ['arjun', 'rohan'],
      createdAt: '2026-12-01T12:00:00.000Z',
      createdBy: 'kabir',
    },
  ];

  const balances = calculateMemberBalances(members, expenses, []);
  assert.equal(
    balances.reduce((s, b) => s + b.netPaise, 0),
    0
  );
  assert.equal(balances.find((b) => b.memberId === 'kabir')!.netPaise, 10001);
  assert.equal(balances.find((b) => b.memberId === 'arjun')!.netPaise, -5001);
  assert.equal(balances.find((b) => b.memberId === 'rohan')!.netPaise, -5000);
});

test('pending settlements do not clear balances until confirmed by creditor', () => {
  const seed = createSeedRoom();
  // Seed: Kabir owes Arjun ₹367 (36700 paise)

  // 1. Bystander (Dev) cannot initiate Kabir -> Arjun settlement
  const bystanderAttempt = applyRoomAction(seed, {
    type: 'settlement:initiate',
    actorId: 'm-dev',
    fromMemberId: 'm-kabir',
    toMemberId: 'm-arjun',
    amountPaise: 20000,
    method: 'upi',
  });
  assert.equal(bystanderAttempt.ok, false);
  if (!bystanderAttempt.ok) assert.equal(bystanderAttempt.status, 403);

  // 2. Kabir initiates partial payment of ₹200 (20000 paise) -> status pending
  const initiated = applyRoomAction(seed, {
    type: 'settlement:initiate',
    actorId: 'm-kabir',
    fromMemberId: 'm-kabir',
    toMemberId: 'm-arjun',
    amountPaise: 20000,
    method: 'upi',
    referenceNote: 'UTR 4321',
  });
  assert.equal(initiated.ok, true);
  if (!initiated.ok) return;

  // Balance should STILL show ₹367 owed to Arjun before confirmation!
  const balancesBeforeConfirm = calculateMemberBalances(
    initiated.room.members,
    initiated.room.expenses,
    initiated.room.settlements
  );
  assert.equal(
    balancesBeforeConfirm.find((b) => b.memberId === 'm-arjun')!.netPaise,
    36700
  );
  const pendingPair = getPendingSettlementsForPair(
    initiated.room.settlements,
    'm-kabir',
    'm-arjun'
  );
  assert.equal(pendingPair.totalPendingPaise, 20000);

  // 3. Kabir cannot confirm his own payment or double-submit past remaining ₹167
  const settleId = initiated.room.settlements[0].id;
  const selfConfirm = applyRoomAction(initiated.room, {
    type: 'settlement:confirm',
    actorId: 'm-kabir',
    settlementId: settleId,
  });
  assert.equal(selfConfirm.ok, false);

  const overPay = applyRoomAction(initiated.room, {
    type: 'settlement:initiate',
    actorId: 'm-kabir',
    fromMemberId: 'm-kabir',
    toMemberId: 'm-arjun',
    amountPaise: 20000, // Only 16700 remaining unpending
    method: 'upi',
  });
  assert.equal(overPay.ok, false);

  // 4. Arjun confirms receipt -> Arjun net becomes 36700 - 20000 = 16700
  const confirmed = applyRoomAction(initiated.room, {
    type: 'settlement:confirm',
    actorId: 'm-arjun',
    settlementId: settleId,
  });
  assert.equal(confirmed.ok, true);
  if (!confirmed.ok) return;

  const balancesAfterConfirm = calculateMemberBalances(
    confirmed.room.members,
    confirmed.room.expenses,
    confirmed.room.settlements
  );
  assert.equal(
    balancesAfterConfirm.find((b) => b.memberId === 'm-arjun')!.netPaise,
    16700
  );
});

test('creditor rejection restores full unpending state and logs reason in audit entry', () => {
  const seed = createSeedRoom();
  const initiated = applyRoomAction(seed, {
    type: 'settlement:initiate',
    actorId: 'm-rohan',
    fromMemberId: 'm-rohan',
    toMemberId: 'm-dev',
    amountPaise: 61900,
    method: 'upi',
  });
  assert.equal(initiated.ok, true);
  if (!initiated.ok) return;

  const settleId = initiated.room.settlements[0].id;
  const rejected = applyRoomAction(initiated.room, {
    type: 'settlement:reject',
    actorId: 'm-dev',
    settlementId: settleId,
    reason: 'Still pending in bank',
  });
  assert.equal(rejected.ok, true);
  if (!rejected.ok) return;

  assert.equal(rejected.room.settlements[0].status, 'rejected');
  assert.equal(
    rejected.room.settlements[0].rejectionReason,
    'Still pending in bank'
  );
  assert.equal(
    getPendingSettlementsForPair(
      rejected.room.settlements,
      'm-rohan',
      'm-dev'
    ).totalPendingPaise,
    0
  );
  assert.match(rejected.room.auditLogs[0].message, /not received/i);
  assert.match(rejected.room.auditLogs[0].message, /Still pending in bank/);
});

test('settlement:nudge logs audit entry and rejects non-creditor actors', () => {
  const seed = createSeedRoom();
  const invalid = applyRoomAction(seed, {
    type: 'settlement:nudge',
    actorId: 'm-kabir',
    fromMemberId: 'm-kabir',
    toMemberId: 'm-arjun',
    amountPaise: 36700,
  });
  assert.equal(invalid.ok, false);

  const valid = applyRoomAction(seed, {
    type: 'settlement:nudge',
    actorId: 'm-arjun',
    fromMemberId: 'm-kabir',
    toMemberId: 'm-arjun',
    amountPaise: 36700,
  });
  assert.equal(valid.ok, true);
  if (!valid.ok) return;
  assert.equal(valid.room.auditLogs[0].action, 'settlement_nudged');
  assert.match(valid.room.auditLogs[0].message, /Arjun nudged Kabir for ₹367/);
});

test('room:update requires 4-digit PINs for newly added members and member:set_pin requires 4 digits', () => {
  const seed = createSeedRoom();
  const missingPin = applyRoomAction(seed, {
    type: 'room:update',
    actorId: 'm-arjun',
    name: seed.name,
    groupType: seed.groupType,
    members: [...seed.members, { id: 'm-meera', name: 'Meera' }],
  });
  assert.equal(missingPin.ok, false);

  const validAdd = applyRoomAction(seed, {
    type: 'room:update',
    actorId: 'm-arjun',
    name: seed.name,
    groupType: seed.groupType,
    members: [...seed.members, { id: 'm-meera', name: 'Meera' }],
    newMemberPins: { 'm-meera': '5678' },
  });
  assert.equal(validAdd.ok, true);

  const badPinUpdate = applyRoomAction(seed, {
    type: 'member:set_pin',
    actorId: 'm-arjun',
    memberId: 'm-arjun',
    newPin: '12',
  });
  assert.equal(badPinUpdate.ok, false);

  const validPinUpdate = applyRoomAction(seed, {
    type: 'member:set_pin',
    actorId: 'm-arjun',
    memberId: 'm-arjun',
    newPin: '9999',
  });
  assert.equal(validPinUpdate.ok, true);
});

test('UPI URI builder, validator, INR formatting, WhatsApp summary & nudge', () => {
  assert.equal(isValidUpiId('arjun@okicici'), true);
  assert.equal(isValidUpiId('rohan.m@ybl'), true);
  assert.equal(isValidUpiId('not-a-upi'), false);

  const uri = buildUpiUri({
    upiId: 'arjun@okicici',
    payeeName: 'Arjun Sharma',
    amountPaise: 36750,
    note: 'Hisaab Indiranagar 4BHK',
  });
  assert.equal(
    uri,
    'upi://pay?pa=arjun@okicici&pn=Arjun%20Sharma&am=367.50&cu=INR&tn=Hisaab%20Indiranagar%204BHK'
  );
  assert.equal(
    buildUpiAppUri('gpay', {
      upiId: 'arjun@okicici',
      payeeName: 'Arjun Sharma',
      amountPaise: 36750,
      note: 'Hisaab',
    }),
    'tez://upi/pay?pa=arjun@okicici&pn=Arjun%20Sharma&am=367.50&cu=INR&tn=Hisaab'
  );
  assert.match(
    buildUpiAppUri('phonepe', {
      upiId: 'arjun@okicici',
      payeeName: 'Arjun',
      amountPaise: 36750,
      note: 'Hisaab',
    }),
    /^phonepe:\/\/pay\?/
  );
  assert.match(
    buildUpiAppUri('paytm', {
      upiId: 'arjun@okicici',
      payeeName: 'Arjun',
      amountPaise: 36750,
      note: 'Hisaab',
    }),
    /^paytmmp:\/\/pay\?/
  );

  assert.equal(formatINR(119600), '₹1,196');
  assert.equal(formatINR(6333), '₹63.33');
  assert.equal(formatINR(-45000), '-₹450');

  const seed = createSeedRoom();
  const balances = calculateMemberBalances(seed.members, seed.expenses, []);
  const transfers = simplifyDebts(balances);
  const summary = formatWhatsAppSummary(seed, transfers);
  assert.match(summary, /Indiranagar 4BHK/);

  const nudge = buildWhatsAppNudgeText({
    roomName: 'Goa Trip',
    debtorName: 'Kabir',
    creditorName: 'Arjun',
    creditorUpiId: 'arjun@okicici',
    amountPaise: 36700,
  });
  assert.match(nudge, /Goa Trip/);
  assert.match(nudge, /₹367/);
  assert.match(nudge, /arjun@okicici/);
});

test('simplifyDebts zeroes out balances when all transfers are confirmed', () => {
  const seed = createSeedRoom();
  const initialBalances = calculateMemberBalances(
    seed.members,
    seed.expenses,
    seed.settlements
  );
  const transfers = simplifyDebts(initialBalances);
  const settlements: Settlement[] = transfers.map((t, idx) => ({
    id: `s-${idx}`,
    roomId: seed.id,
    fromMemberId: t.fromMemberId,
    toMemberId: t.toMemberId,
    amountPaise: t.amountPaise,
    method: 'upi',
    status: 'confirmed',
    createdAt: '2026-12-01T12:05:00.000Z',
    recordedBy: t.toMemberId,
  }));

  const settledBalances = calculateMemberBalances(
    seed.members,
    seed.expenses,
    settlements
  );
  for (const b of settledBalances) {
    assert.equal(b.netPaise, 0);
  }
  assert.equal(simplifyDebts(settledBalances).length, 0);
});

test('quick exact and shares splits compute zero-drift paise and validate totals', () => {
  const seed = createSeedRoom();

  // Mismatched exact split fails validation
  const badExact = applyRoomAction(seed, {
    type: 'expense:upsert',
    actorId: 'm-arjun',
    expense: {
      title: 'Steak & Drinks',
      mode: 'quick',
      splitMethod: 'exact',
      totalPaise: 150000,
      paidBy: 'm-arjun',
      sharedBy: ['m-arjun', 'm-rohan'],
      customSplitsPaise: { 'm-arjun': 100000, 'm-rohan': 30000 },
    },
  });
  assert.equal(badExact.ok, false);

  // Valid exact split succeeds and computes exact consumption
  const goodExact = applyRoomAction(seed, {
    type: 'expense:upsert',
    actorId: 'm-arjun',
    expense: {
      title: 'Steak & Drinks',
      mode: 'quick',
      splitMethod: 'exact',
      totalPaise: 150000,
      paidBy: 'm-arjun',
      sharedBy: ['m-arjun', 'm-rohan'],
      customSplitsPaise: { 'm-arjun': 110000, 'm-rohan': 40000 },
    },
  });
  assert.equal(goodExact.ok, true);
  if (!goodExact.ok) return;

  const exactConsumption = computeExpenseConsumption(goodExact.room.expenses[0]);
  assert.deepEqual(exactConsumption, { 'm-arjun': 110000, 'm-rohan': 40000 });

  // Shares split (e.g., 2x vs 1x on ₹100.01) distributes remainder deterministically
  const goodShares = applyRoomAction(goodExact.room, {
    type: 'expense:upsert',
    actorId: 'm-dev',
    expense: {
      title: 'Cab',
      mode: 'quick',
      splitMethod: 'shares',
      totalPaise: 10001,
      paidBy: 'm-dev',
      sharedBy: ['m-arjun', 'm-rohan'],
      splitWeights: { 'm-arjun': 2, 'm-rohan': 1 },
    },
  });
  assert.equal(goodShares.ok, true);
  if (!goodShares.ok) return;

  const sharesConsumption = computeExpenseConsumption(goodShares.room.expenses[0]);
  assert.equal(sharesConsumption['m-arjun'] + sharesConsumption['m-rohan'], 10001);
  assert.equal(sharesConsumption['m-arjun'], 6667);
  assert.equal(sharesConsumption['m-rohan'], 3334);

  const balances = calculateMemberBalances(
    goodShares.room.members,
    goodShares.room.expenses,
    goodShares.room.settlements
  );
  assert.equal(
    balances.reduce((sum, b) => sum + b.netPaise, 0),
    0
  );
});

test('room:update rejects duplicate member names case-insensitively', () => {
  const seed = createSeedRoom();
  const dup = applyRoomAction(seed, {
    type: 'room:update',
    actorId: 'm-arjun',
    name: seed.name,
    groupType: seed.groupType,
    members: [...seed.members, { id: 'm-dup', name: 'arjun ' }],
    newMemberPins: { 'm-dup': '5555' },
  });
  assert.equal(dup.ok, false);
});

test('avatar helpers handle emojis, multi-word initials, editorial tones, and safe data URLs', () => {
  assert.equal(getAvatarInitials('Arjun'), 'AR');
  assert.equal(getAvatarInitials('Arjun Sharma'), 'AS');
  assert.equal(getAvatarInitials('🔥Dev'), 'DE');
  assert.equal(getAvatarInitials('👑'), '👑');
  assert.equal(getAvatarInitials('   '), '?');

  const toneA = getEditorialAvatarTone('m-arjun');
  const toneB = getEditorialAvatarTone('m-rohan');
  assert.ok(toneA.bgClass.startsWith('bg-['));
  assert.notEqual(toneA.bgClass, toneB.bgClass);

  const validWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  assert.equal(isValidAvatarUrl(validWebp), true);
  assert.equal(isValidAvatarUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidAvatarUrl('https://evil.example/tracker.png'), false);
  assert.equal(isValidAvatarUrl(''), false);

  const seed = createSeedRoom();

  // Another member cannot overwrite Arjun's photo
  const forbidden = applyRoomAction(seed, {
    type: 'member:update_avatar',
    actorId: 'm-rohan',
    memberId: 'm-arjun',
    avatarUrl: validWebp,
  });
  assert.equal(forbidden.ok, false);
  if (!forbidden.ok) assert.equal(forbidden.status, 403);

  // Invalid SVG payload rejected
  const invalidUrl = applyRoomAction(seed, {
    type: 'member:update_avatar',
    actorId: 'm-arjun',
    memberId: 'm-arjun',
    avatarUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
  });
  assert.equal(invalidUrl.ok, false);

  // Self-update succeeds and persists through room:update
  const updated = applyRoomAction(seed, {
    type: 'member:update_avatar',
    actorId: 'm-arjun',
    memberId: 'm-arjun',
    avatarUrl: validWebp,
  });
  assert.equal(updated.ok, true);
  if (!updated.ok) return;
  assert.equal(
    updated.room.members.find((m) => m.id === 'm-arjun')?.avatarUrl,
    validWebp
  );

  const afterRoomEdit = applyRoomAction(updated.room, {
    type: 'room:update',
    actorId: 'm-arjun',
    name: 'Indiranagar 4BHK Updated',
    groupType: 'flat',
    members: updated.room.members.map((m) => ({ ...m, avatarUrl: undefined })),
  });
  assert.equal(afterRoomEdit.ok, true);
  if (!afterRoomEdit.ok) return;
  assert.equal(
    afterRoomEdit.room.members.find((m) => m.id === 'm-arjun')?.avatarUrl,
    validWebp
  );

  // Removing photo clears avatarUrl
  const cleared = applyRoomAction(afterRoomEdit.room, {
    type: 'member:update_avatar',
    actorId: 'm-arjun',
    memberId: 'm-arjun',
    avatarUrl: undefined,
  });
  assert.equal(cleared.ok, true);
  if (!cleared.ok) return;
  assert.equal(
    cleared.room.members.find((m) => m.id === 'm-arjun')?.avatarUrl,
    undefined
  );
});

test('onboarding helpers generate non-trivial 4-digit PINs and WhatsApp invite messages', () => {
  assert.equal(getGroupTypeLabel('flat'), 'Flat');
  assert.equal(getGroupTypeLabel('trip'), 'Trip');
  assert.equal(getGroupTypeLabel('circle'), 'Friend Circle');
  assert.equal(getGroupTypeLabel('dinner'), 'Dinner / Outing');

  // Even if randomFn first yields 0000/1111 style pattern (e.g. 0.0123 -> 1111), it avoids repeating digits
  const fallbackPin = generateSeatPin(() => 0.01234);
  assert.match(fallbackPin, /^\d{4}$/);
  assert.equal(/^(\d)\1{3}$/.test(fallbackPin), false);

  const samplePin = generateSeatPin(() => 0.35);
  assert.match(samplePin, /^\d{4}$/);

  const invite = buildGroupInviteMessage({
    roomName: 'Goa Weekend',
    roomUrl: 'https://hisaab.app/?room=room-123',
    creatorName: 'Ananya',
    memberPins: [
      { name: 'Rohan', pin: '4821' },
      { name: 'Kabir', pin: '7392' },
    ],
  });
  assert.match(invite, /\*Join Goa Weekend on Hisaab\*/);
  assert.match(invite, /Ananya set up our shared bill & UPI ledger/);
  assert.match(invite, /https:\/\/hisaab\.app\/\?room=room-123/);
  assert.match(invite, /Rohan: 4821/);
  assert.match(invite, /Kabir: 7392/);
});


