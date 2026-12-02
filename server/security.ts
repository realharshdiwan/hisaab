import crypto from 'node:crypto';
import type { Store } from './store.ts';

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPinHash(pin: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function issueToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

const PIN_WINDOW_MS = 15 * 60 * 1000;
const PIN_LOCK_MS = 15 * 60 * 1000;
const PIN_MAX_ATTEMPTS = 5;
const IP_MAX_ATTEMPTS = 40;

function pairKey(ip: string, roomId: string, memberId: string): string {
  return `pin|${ip}|${roomId}|${memberId}`;
}

function ipKey(ip: string): string {
  return `pin-ip|${ip}`;
}

export interface LimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

async function checkAttempt(
  store: Store,
  key: string,
  maxAttempts: number,
  now: number
): Promise<LimitResult> {
  const state = await store.getPinAttempt(key);
  if (!state) return { allowed: true, retryAfterSec: 0 };
  if (state.lockedUntil && state.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((state.lockedUntil - now) / 1000),
    };
  }
  if (now - state.windowStartedAt > PIN_WINDOW_MS) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (state.attempts >= maxAttempts) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil(PIN_LOCK_MS / 1000),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function checkPinRateLimit(
  store: Store,
  ip: string,
  roomId: string,
  memberId: string
): Promise<LimitResult> {
  const now = Date.now();
  const pair = await checkAttempt(
    store,
    pairKey(ip, roomId, memberId),
    PIN_MAX_ATTEMPTS,
    now
  );
  if (!pair.allowed) return pair;
  return checkAttempt(store, ipKey(ip), IP_MAX_ATTEMPTS, now);
}

export async function recordPinFailure(
  store: Store,
  ip: string,
  roomId: string,
  memberId: string
): Promise<void> {
  const now = Date.now();
  await bumpAttempt(
    store,
    pairKey(ip, roomId, memberId),
    PIN_MAX_ATTEMPTS,
    now
  );
  await bumpAttempt(store, ipKey(ip), IP_MAX_ATTEMPTS, now);
}

async function bumpAttempt(
  store: Store,
  key: string,
  maxAttempts: number,
  now: number
): Promise<void> {
  const current = await store.getPinAttempt(key);
  const windowExpired =
    !current || now - current.windowStartedAt > PIN_WINDOW_MS;
  const attempts = windowExpired ? 1 : current.attempts + 1;
  await store.setPinAttempt(key, {
    attempts,
    windowStartedAt: windowExpired ? now : current.windowStartedAt,
    lockedUntil:
      attempts >= maxAttempts ? now + PIN_LOCK_MS : current?.lockedUntil ?? null,
  });
}

export async function clearPinFailures(
  store: Store,
  ip: string,
  roomId: string,
  memberId: string
): Promise<void> {
  await store.clearPinAttempt(pairKey(ip, roomId, memberId));
}

interface WindowEntry {
  count: number;
  resetAt: number;
}

export class FixedWindowLimiter {
  private entries = new Map<string, WindowEntry>();

  check(key: string, limit: number, windowMs: number): LimitResult {
    const now = Date.now();
    const current = this.entries.get(key);
    if (!current || current.resetAt <= now) {
      this.entries.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    current.count += 1;
    if (current.count > limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= now) this.entries.delete(key);
    }
  }
}

export const createRoomLimiter = new FixedWindowLimiter();
export const actionLimiter = new FixedWindowLimiter();

if (typeof setInterval === 'function') {
  setInterval(() => {
    createRoomLimiter.prune();
    actionLimiter.prune();
  }, 60_000).unref?.();
}
