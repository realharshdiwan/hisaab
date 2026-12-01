import type { LedgerState, LedgerSyncAdapter } from '../types/ledger.ts';
import { createInitialLedgerState } from './seed.ts';

const STORAGE_KEY = 'hisaab.ledger.v1';
const DEVICE_KEY = 'hisaab.device.v1';
const LOCAL_SYNC_EVENT = 'hisaab:ledger-sync';

export interface DeviceIdentityStore {
  claimedMemberByRoom: Record<string, string>;
  seatTokensByRoom: Record<string, Record<string, string>>;
}

function isValidLedgerState(data: unknown): data is LedgerState {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<LedgerState>;
  return (
    Array.isArray(candidate.rooms) &&
    candidate.rooms.length > 0 &&
    typeof candidate.activeRoomId === 'string' &&
    typeof candidate.viewerByRoom === 'object' &&
    candidate.viewerByRoom !== null
  );
}

export function loadDeviceIdentity(): DeviceIdentityStore {
  if (typeof window === 'undefined') {
    return { claimedMemberByRoom: {}, seatTokensByRoom: {} };
  }
  try {
    const raw = window.localStorage.getItem(DEVICE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DeviceIdentityStore>;
      if (
        parsed &&
        typeof parsed.claimedMemberByRoom === 'object' &&
        parsed.claimedMemberByRoom !== null
      ) {
        return {
          claimedMemberByRoom: parsed.claimedMemberByRoom,
          seatTokensByRoom:
            parsed.seatTokensByRoom &&
            typeof parsed.seatTokensByRoom === 'object'
              ? parsed.seatTokensByRoom
              : {},
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return { claimedMemberByRoom: {}, seatTokensByRoom: {} };
}

export function saveDeviceIdentity(store: DeviceIdentityStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEVICE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

export const localLedgerAdapter: LedgerSyncAdapter = {
  loadState(): LedgerState {
    if (typeof window === 'undefined') {
      return createInitialLedgerState();
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isValidLedgerState(parsed)) {
          return parsed;
        }
      }
    } catch {
      // Fallback to clean seed state if storage is corrupted or unavailable
    }
    const fallback = createInitialLedgerState();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
    } catch {
      // Ignore quota / privacy mode errors
    }
    return fallback;
  },

  saveState(state: LedgerState): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      window.dispatchEvent(
        new CustomEvent<LedgerState>(LOCAL_SYNC_EVENT, { detail: state })
      );
    } catch {
      // Ignore quota / privacy mode errors
    }
  },

  subscribe(onChange: (nextState: LedgerState) => void): () => void {
    if (typeof window === 'undefined') {
      return () => {};
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      try {
        const parsed: unknown = JSON.parse(event.newValue);
        if (isValidLedgerState(parsed)) {
          onChange(parsed);
        }
      } catch {
        // Ignore malformed storage payload
      }
    };

    const handleLocalSync = (event: Event) => {
      const customEvent = event as CustomEvent<LedgerState>;
      if (isValidLedgerState(customEvent.detail)) {
        onChange(customEvent.detail);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(LOCAL_SYNC_EVENT, handleLocalSync);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(LOCAL_SYNC_EVENT, handleLocalSync);
    };
  },
};

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}
