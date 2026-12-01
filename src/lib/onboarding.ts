import type { GroupType } from '../types/ledger.ts';

export const ONBOARDING_STORAGE_KEY = 'hisaab.onboarded.v1';

export interface GroupTypeOption {
  id: GroupType;
  label: string;
  placeholder: string;
  suggestions: string[];
}

export const GROUP_TYPE_OPTIONS: GroupTypeOption[] = [
  {
    id: 'flat',
    label: 'Flat',
    placeholder: 'e.g., Indiranagar 4BHK',
    suggestions: ['Indiranagar 4BHK', 'Koramangala 3BHK', 'HSR Flat'],
  },
  {
    id: 'trip',
    label: 'Trip',
    placeholder: 'e.g., Goa Weekend Trip',
    suggestions: ['Goa Weekend', 'Manali Crew', 'Coorg Roadtrip'],
  },
  {
    id: 'circle',
    label: 'Friend Circle',
    placeholder: 'e.g., Weekend Crew',
    suggestions: ['Weekend Crew', 'College Gang', 'Office Chai'],
  },
  {
    id: 'dinner',
    label: 'Dinner / Outing',
    placeholder: 'e.g., Friday Night Dinner',
    suggestions: ['Friday Dinner', 'Team Lunch', 'House Party'],
  },
];

export function getGroupTypeLabel(groupType: GroupType): string {
  return (
    GROUP_TYPE_OPTIONS.find((item) => item.id === groupType)?.label ?? 'Group'
  );
}

/**
 * Generates a readable 4-digit seat PIN avoiding trivial repeating digits like "0000".
 */
export function generateSeatPin(randomFn: () => number = Math.random): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const num = Math.floor(1000 + randomFn() * 9000);
    const pin = String(Math.min(9999, Math.max(1000, num)));
    if (!/^(\d)\1{3}$/.test(pin)) {
      return pin;
    }
  }
  return '2468';
}

export function buildGroupInviteMessage(params: {
  roomName: string;
  roomUrl: string;
  creatorName: string;
  memberPins?: Array<{ name: string; pin: string }>;
}): string {
  const lines: string[] = [
    `*Join ${params.roomName} on Hisaab*`,
    `${params.creatorName} set up our shared bill & UPI ledger.`,
    '',
    `Open group: ${params.roomUrl}`,
  ];

  if (params.memberPins && params.memberPins.length > 0) {
    lines.push('');
    lines.push('*Your 4-digit Seat PINs* (tap your name & enter to unlock):');
    for (const entry of params.memberPins) {
      lines.push(`• ${entry.name}: ${entry.pin}`);
    }
  }

  return lines.join('\n');
}

export function hasCompletedOnboarding(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}
