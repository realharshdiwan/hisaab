import type { LedgerState, Room } from '../types/ledger.ts';

export const DEMO_ROOM_ID = 'room-indiranagar-4bhk';

/**
 * The demo room is intentionally public and read-only. This key lets every
 * visitor open the seeded room without exposing any real group's invite key.
 */
export const DEMO_INVITE_KEY = 'hisaab-demo-readonly-invite-key-v1';

export const DEMO_MEMBER_PINS: Record<string, string> = {
  'm-arjun': '1111',
  'm-rohan': '2222',
  'm-kabir': '3333',
  'm-dev': '4444',
};

export function createSeedRoom(): Room {
  const now = new Date('2026-12-01T10:30:00.000Z');
  const t1 = new Date(now.getTime() - 1000 * 60 * 60 * 48).toISOString();
  const t2 = new Date(now.getTime() - 1000 * 60 * 60 * 20).toISOString();
  const t3 = new Date(now.getTime() - 1000 * 60 * 60 * 4).toISOString();

  return {
    id: DEMO_ROOM_ID,
    name: 'Indiranagar 4BHK',
    groupType: 'flat',
    ownerId: 'm-arjun',
    members: [
      { id: 'm-arjun', name: 'Arjun', upiId: 'arjun.sharma@okicici', hasPin: true },
      { id: 'm-rohan', name: 'Rohan', upiId: 'rohan.mehta@ybl', hasPin: true },
      { id: 'm-kabir', name: 'Kabir', hasPin: true },
      { id: 'm-dev', name: 'Dev', upiId: 'dev.kapoor@okaxis', hasPin: true },
    ],
    expenses: [
      {
        id: 'exp-swiggy-biryani',
        roomId: DEMO_ROOM_ID,
        title: 'Swiggy Biryani',
        mode: 'quick',
        totalPaise: 96000,
        paidBy: 'm-dev',
        sharedBy: ['m-arjun', 'm-rohan', 'm-kabir'],
        createdAt: t3,
        createdBy: 'm-dev',
      },
      {
        id: 'exp-eggs-chicken',
        roomId: DEMO_ROOM_ID,
        title: 'Eggs & Chicken',
        mode: 'quick',
        totalPaise: 42000,
        paidBy: 'm-kabir',
        sharedBy: ['m-arjun', 'm-kabir'],
        createdAt: t2,
        createdBy: 'm-kabir',
      },
      {
        id: 'exp-wifi-bill',
        roomId: DEMO_ROOM_ID,
        title: 'Airtel Wi-Fi Bill',
        mode: 'quick',
        totalPaise: 119600,
        paidBy: 'm-arjun',
        sharedBy: ['m-arjun', 'm-rohan', 'm-kabir', 'm-dev'],
        createdAt: t1,
        createdBy: 'm-arjun',
      },
    ],
    settlements: [],
    auditLogs: [
      {
        id: 'log-seed-1',
        roomId: DEMO_ROOM_ID,
        actorId: 'm-dev',
        actorName: 'Dev',
        action: 'expense_added',
        message: "Dev added 'Swiggy Biryani' (₹960) for Arjun, Rohan & Kabir",
        createdAt: t3,
      },
    ],
    createdAt: t1,
    updatedAt: t3,
  };
}

export function createInitialLedgerState(): LedgerState {
  const seedRoom = createSeedRoom();
  return {
    rooms: [seedRoom],
    activeRoomId: seedRoom.id,
    viewerByRoom: {
      [seedRoom.id]: seedRoom.members[0].id,
    },
  };
}
