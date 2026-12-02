import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Room } from '../src/types/ledger.ts';

export interface RoomRecord {
  room: Room;
  inviteKey: string;
  pinHashes: Record<string, string>;
}

export interface SessionRecord {
  roomId: string;
  memberId: string;
  expiresAt: number;
}

export interface PinAttemptState {
  attempts: number;
  windowStartedAt: number;
  lockedUntil: number | null;
}

export interface Store {
  readonly kind: 'json' | 'supabase';
  init(): Promise<void>;
  getRoom(roomId: string): Promise<RoomRecord | null>;
  saveRoom(record: RoomRecord): Promise<void>;
  deleteRoom(roomId: string): Promise<void>;
  createSession(token: string, record: SessionRecord): Promise<void>;
  getSession(token: string): Promise<SessionRecord | null>;
  deleteSession(token: string): Promise<void>;
  deleteSessionsForMember(
    roomId: string,
    memberId: string,
    exceptToken?: string
  ): Promise<void>;
  deleteSessionsForRoom(roomId: string): Promise<void>;
  getPinAttempt(key: string): Promise<PinAttemptState | null>;
  setPinAttempt(key: string, state: PinAttemptState): Promise<void>;
  clearPinAttempt(key: string): Promise<void>;
}

const DATA_DIR = path.resolve(
  process.env.HISAAB_DATA_DIR ?? path.join(process.cwd(), '.data')
);
const STORE_PATH = path.join(DATA_DIR, 'hisaab-store.json');
const SESSION_TTL_MS =
  Math.max(1, Number(process.env.SESSION_TTL_DAYS) || 30) * 24 * 60 * 60 * 1000;

export function newInviteKey(): string {
  return crypto.randomBytes(24).toString('hex');
}

interface PersistedStore {
  version: number;
  rooms: Record<string, Room>;
  inviteKeys: Record<string, string>;
  pinHashes: Record<string, Record<string, string>>;
  sessionTokens: Record<string, SessionRecord>;
  pinAttempts: Record<string, PinAttemptState>;
}

function emptyPersistedStore(): PersistedStore {
  return {
    version: 2,
    rooms: {},
    inviteKeys: {},
    pinHashes: {},
    sessionTokens: {},
    pinAttempts: {},
  };
}

/**
 * Migrates the pre-v2 store and keeps rooms usable. Legacy sessions get a
 * fresh expiry, legacy rooms get an owner and an invite key, and corrupt or
 * missing data is repaired instead of crashing the server.
 */
function migratePersistedStore(raw: unknown): PersistedStore {
  const next = emptyPersistedStore();
  if (!raw || typeof raw !== 'object') return next;
  const candidate = raw as Partial<PersistedStore> & {
    sessionTokens?: Record<string, Partial<SessionRecord>>;
  };

  const now = Date.now();
  const rooms = candidate.rooms ?? {};
  for (const [roomId, room] of Object.entries(rooms)) {
    if (!room || typeof room !== 'object') continue;
    next.rooms[roomId] = {
      ...room,
      ownerId: room.ownerId ?? room.members?.[0]?.id,
      members: Array.isArray(room.members) ? room.members : [],
      expenses: Array.isArray(room.expenses) ? room.expenses : [],
      settlements: Array.isArray(room.settlements) ? room.settlements : [],
      auditLogs: Array.isArray(room.auditLogs) ? room.auditLogs : [],
    } as Room;
    next.inviteKeys[roomId] =
      typeof candidate.inviteKeys?.[roomId] === 'string' &&
      candidate.inviteKeys[roomId].length > 0
        ? candidate.inviteKeys[roomId]
        : newInviteKey();
    next.pinHashes[roomId] = candidate.pinHashes?.[roomId] ?? {};
  }

  for (const [token, record] of Object.entries(
    candidate.sessionTokens ?? {}
  )) {
    if (!record || typeof record.roomId !== 'string') continue;
    if (!next.rooms[record.roomId]) continue;
    next.sessionTokens[token] = {
      roomId: record.roomId,
      memberId: String(record.memberId ?? ''),
      expiresAt:
        typeof record.expiresAt === 'number' && record.expiresAt > now
          ? record.expiresAt
          : now + SESSION_TTL_MS,
    };
  }

  for (const [key, state] of Object.entries(candidate.pinAttempts ?? {})) {
    if (!state || typeof state !== 'object') continue;
    next.pinAttempts[key] = {
      attempts: Math.max(0, Number(state.attempts) || 0),
      windowStartedAt: Number(state.windowStartedAt) || now,
      lockedUntil:
        typeof state.lockedUntil === 'number' ? state.lockedUntil : null,
    };
  }

  return next;
}

export class JsonStore implements Store {
  readonly kind = 'json' as const;
  private state: PersistedStore = emptyPersistedStore();

  async init(): Promise<void> {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_PATH)) {
      try {
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        this.state = migratePersistedStore(JSON.parse(raw));
      } catch {
        const backup = `${STORE_PATH}.corrupt-${Date.now()}`;
        try {
          fs.renameSync(STORE_PATH, backup);
          console.warn(
            `[store] Existing store was unreadable; preserved it at ${backup}`
          );
        } catch {
          // Ignore backup errors and continue with an empty store.
        }
        this.state = emptyPersistedStore();
      }
    }
    this.flush();
  }

  private flush(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tempPath, STORE_PATH);
  }

  private pruneSessions(): void {
    const now = Date.now();
    for (const [token, record] of Object.entries(this.state.sessionTokens)) {
      if (record.expiresAt <= now) delete this.state.sessionTokens[token];
    }
  }

  async getRoom(roomId: string): Promise<RoomRecord | null> {
    const room = this.state.rooms[roomId];
    if (!room) return null;
    return {
      room,
      inviteKey: this.state.inviteKeys[roomId] ?? newInviteKey(),
      pinHashes: this.state.pinHashes[roomId] ?? {},
    };
  }

  async saveRoom(record: RoomRecord): Promise<void> {
    this.state.rooms[record.room.id] = record.room;
    this.state.inviteKeys[record.room.id] = record.inviteKey;
    this.state.pinHashes[record.room.id] = record.pinHashes;
    this.flush();
  }

  async deleteRoom(roomId: string): Promise<void> {
    delete this.state.rooms[roomId];
    delete this.state.inviteKeys[roomId];
    delete this.state.pinHashes[roomId];
    for (const [token, record] of Object.entries(this.state.sessionTokens)) {
      if (record.roomId === roomId) delete this.state.sessionTokens[token];
    }
    this.flush();
  }

  async createSession(token: string, record: SessionRecord): Promise<void> {
    this.pruneSessions();
    this.state.sessionTokens[token] = record;
    this.flush();
  }

  async getSession(token: string): Promise<SessionRecord | null> {
    const record = this.state.sessionTokens[token];
    if (!record) return null;
    if (record.expiresAt <= Date.now()) {
      delete this.state.sessionTokens[token];
      this.flush();
      return null;
    }
    return record;
  }

  async deleteSession(token: string): Promise<void> {
    if (this.state.sessionTokens[token]) {
      delete this.state.sessionTokens[token];
      this.flush();
    }
  }

  async deleteSessionsForMember(
    roomId: string,
    memberId: string,
    exceptToken?: string
  ): Promise<void> {
    let changed = false;
    for (const [token, record] of Object.entries(this.state.sessionTokens)) {
      if (
        record.roomId === roomId &&
        record.memberId === memberId &&
        token !== exceptToken
      ) {
        delete this.state.sessionTokens[token];
        changed = true;
      }
    }
    if (changed) this.flush();
  }

  async deleteSessionsForRoom(roomId: string): Promise<void> {
    let changed = false;
    for (const [token, record] of Object.entries(this.state.sessionTokens)) {
      if (record.roomId === roomId) {
        delete this.state.sessionTokens[token];
        changed = true;
      }
    }
    if (changed) this.flush();
  }

  async getPinAttempt(key: string): Promise<PinAttemptState | null> {
    return this.state.pinAttempts[key] ?? null;
  }

  async setPinAttempt(
    key: string,
    state: PinAttemptState
  ): Promise<void> {
    this.state.pinAttempts[key] = state;
    this.flush();
  }

  async clearPinAttempt(key: string): Promise<void> {
    if (this.state.pinAttempts[key]) {
      delete this.state.pinAttempts[key];
      this.flush();
    }
  }
}

/**
 * Supabase-backed store. The app only needs a service-role key on the server;
 * the browser never talks to Supabase directly. RLS is enabled with no public
 * policies, so only this server credential can read or write these tables.
 */
export class SupabaseStore implements Store {
  readonly kind = 'supabase' as const;
  private client: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.client = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async init(): Promise<void> {
    const { error } = await this.client
      .from('hisaab_rooms')
      .select('id')
      .limit(1);
    if (error) {
      throw new Error(
        `Supabase is not ready: ${error.message}. Run the SQL in supabase/migrations/0001_init.sql and check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.`
      );
    }
  }

  async getRoom(roomId: string): Promise<RoomRecord | null> {
    const [roomResult, secretResult] = await Promise.all([
      this.client
        .from('hisaab_rooms')
        .select('data')
        .eq('id', roomId)
        .maybeSingle(),
      this.client
        .from('hisaab_room_secrets')
        .select('invite_key, pin_hashes')
        .eq('room_id', roomId)
        .maybeSingle(),
    ]);
    if (roomResult.error) throw new Error(roomResult.error.message);
    if (secretResult.error) throw new Error(secretResult.error.message);
    if (!roomResult.data) return null;
    return {
      room: roomResult.data.data as Room,
      inviteKey: (secretResult.data?.invite_key as string) ?? newInviteKey(),
      pinHashes:
        (secretResult.data?.pin_hashes as Record<string, string>) ?? {},
    };
  }

  async saveRoom(record: RoomRecord): Promise<void> {
    const now = new Date().toISOString();
    const roomResult = await this.client.from('hisaab_rooms').upsert({
      id: record.room.id,
      data: record.room,
      updated_at: now,
    });
    if (roomResult.error) throw new Error(roomResult.error.message);

    const secretResult = await this.client.from('hisaab_room_secrets').upsert({
      room_id: record.room.id,
      invite_key: record.inviteKey,
      pin_hashes: record.pinHashes,
      updated_at: now,
    });
    if (secretResult.error) throw new Error(secretResult.error.message);
  }

  async deleteRoom(roomId: string): Promise<void> {
    const result = await this.client
      .from('hisaab_rooms')
      .delete()
      .eq('id', roomId);
    if (result.error) throw new Error(result.error.message);
  }

  async createSession(
    token: string,
    record: SessionRecord
  ): Promise<void> {
    const result = await this.client.from('hisaab_sessions').upsert({
      token,
      room_id: record.roomId,
      member_id: record.memberId,
      expires_at: new Date(record.expiresAt).toISOString(),
    });
    if (result.error) throw new Error(result.error.message);
  }

  async getSession(token: string): Promise<SessionRecord | null> {
    const { data, error } = await this.client
      .from('hisaab_sessions')
      .select('room_id, member_id, expires_at')
      .eq('token', token)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const expiresAt = new Date(data.expires_at as string).getTime();
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      await this.deleteSession(token);
      return null;
    }
    return {
      roomId: data.room_id as string,
      memberId: data.member_id as string,
      expiresAt,
    };
  }

  async deleteSession(token: string): Promise<void> {
    const { error } = await this.client
      .from('hisaab_sessions')
      .delete()
      .eq('token', token);
    if (error) throw new Error(error.message);
  }

  async deleteSessionsForMember(
    roomId: string,
    memberId: string,
    exceptToken?: string
  ): Promise<void> {
    let query = this.client
      .from('hisaab_sessions')
      .delete()
      .eq('room_id', roomId)
      .eq('member_id', memberId);
    if (exceptToken) query = query.neq('token', exceptToken);
    const { error } = await query;
    if (error) throw new Error(error.message);
  }

  async deleteSessionsForRoom(roomId: string): Promise<void> {
    const { error } = await this.client
      .from('hisaab_sessions')
      .delete()
      .eq('room_id', roomId);
    if (error) throw new Error(error.message);
  }

  async getPinAttempt(key: string): Promise<PinAttemptState | null> {
    const { data, error } = await this.client
      .from('hisaab_pin_attempts')
      .select('attempts, window_started_at, locked_until')
      .eq('key', key)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return {
      attempts: Number(data.attempts) || 0,
      windowStartedAt: new Date(
        data.window_started_at as string
      ).getTime(),
      lockedUntil: data.locked_until
        ? new Date(data.locked_until as string).getTime()
        : null,
    };
  }

  async setPinAttempt(
    key: string,
    state: PinAttemptState
  ): Promise<void> {
    const { error } = await this.client.from('hisaab_pin_attempts').upsert({
      key,
      attempts: state.attempts,
      window_started_at: new Date(state.windowStartedAt).toISOString(),
      locked_until: state.lockedUntil
        ? new Date(state.lockedUntil).toISOString()
        : null,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
  }

  async clearPinAttempt(key: string): Promise<void> {
    const { error } = await this.client
      .from('hisaab_pin_attempts')
      .delete()
      .eq('key', key);
    if (error) throw new Error(error.message);
  }
}

export async function createStore(): Promise<Store> {
  const requested = (process.env.HISAAB_STORE ?? '').toLowerCase();
  const hasSupabase = Boolean(
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  const useSupabase =
    requested === 'supabase' || (requested !== 'json' && hasSupabase);

  if (useSupabase) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error(
        'HISAAB_STORE=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
      );
    }
    const store = new SupabaseStore(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    );
    await store.init();
    return store;
  }

  const store = new JsonStore();
  await store.init();
  return store;
}

export function sessionTtlMs(): number {
  return SESSION_TTL_MS;
}
