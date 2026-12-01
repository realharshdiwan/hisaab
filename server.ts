import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { isValidAvatarUrl } from './src/lib/avatar.ts';
import { applyRoomAction } from './src/lib/roomEngine.ts';
import { createSeedRoom, DEMO_MEMBER_PINS, DEMO_ROOM_ID } from './src/lib/seed.ts';
import { isValidUpiId } from './src/lib/upi.ts';
import type { GroupType, Member, Room, RoomActionPayload } from './src/types/ledger.ts';

interface SessionRecord {
  roomId: string;
  memberId: string;
}

interface PersistedStore {
  rooms: Record<string, Room>;
  pinHashes: Record<string, Record<string, string>>; // roomId -> memberId -> "salt:hash"
  sessionTokens: Record<string, SessionRecord>; // token -> { roomId, memberId }
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'hisaab-store.json');
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinHash(pin: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function createDemoPinHashes(): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const [memberId, pin] of Object.entries(DEMO_MEMBER_PINS)) {
    hashes[memberId] = hashPin(pin);
  }
  return hashes;
}

function loadStore(): PersistedStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      if (parsed && parsed.rooms && Object.keys(parsed.rooms).length > 0) {
        const pinHashes = parsed.pinHashes ?? {};
        // Ensure demo room members always have mandatory PIN hashes
        if (parsed.rooms[DEMO_ROOM_ID]) {
          const demoHashes = pinHashes[DEMO_ROOM_ID] ?? {};
          let patched = false;
          for (const [memberId, defaultPin] of Object.entries(DEMO_MEMBER_PINS)) {
            if (!demoHashes[memberId]) {
              demoHashes[memberId] = hashPin(defaultPin);
              patched = true;
            }
          }
          pinHashes[DEMO_ROOM_ID] = demoHashes;
          const loaded: PersistedStore = {
            rooms: parsed.rooms,
            pinHashes,
            sessionTokens: parsed.sessionTokens ?? {},
          };
          if (patched) {
            saveStore(loaded);
          }
          return loaded;
        }
        return {
          rooms: parsed.rooms,
          pinHashes,
          sessionTokens: parsed.sessionTokens ?? {},
        };
      }
    }
  } catch {
    // Fallback to fresh seed store
  }
  const seed = createSeedRoom();
  const initial: PersistedStore = {
    rooms: { [seed.id]: seed },
    pinHashes: {
      [seed.id]: createDemoPinHashes(),
    },
    sessionTokens: {},
  };
  saveStore(initial);
  return initial;
}

function saveStore(store: PersistedStore): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tempPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tempPath, STORE_PATH);
}

const store = loadStore();

function issueSeatToken(roomId: string, memberId: string): string {
  const token = crypto.randomBytes(24).toString('hex');
  store.sessionTokens[token] = { roomId, memberId };
  return token;
}

function isValidSeatToken(
  token: string | undefined,
  roomId: string,
  memberId: string
): boolean {
  if (!token) return false;
  const record = store.sessionTokens[token];
  return Boolean(
    record && record.roomId === roomId && record.memberId === memberId
  );
}

// Room-isolated WebSocket subscribers
const roomSubscribers = new Map<string, Set<WebSocket>>();

function subscribeClient(ws: WebSocket, roomId: string): void {
  for (const [existingRoom, clients] of roomSubscribers.entries()) {
    if (existingRoom !== roomId) {
      clients.delete(ws);
    }
  }
  let clients = roomSubscribers.get(roomId);
  if (!clients) {
    clients = new Set<WebSocket>();
    roomSubscribers.set(roomId, clients);
  }
  clients.add(ws);
}

function unsubscribeClient(ws: WebSocket): void {
  for (const clients of roomSubscribers.values()) {
    clients.delete(ws);
  }
}

function broadcastRoomState(room: Room): void {
  const clients = roomSubscribers.get(room.id);
  if (!clients || clients.size === 0) return;
  const payload = JSON.stringify({ type: 'room:state', room });
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function sanitizeRoomWithPinFlags(room: Room): Room {
  const hashes = store.pinHashes[room.id] ?? {};
  return {
    ...room,
    members: room.members.map((m) => ({
      id: m.id,
      name: m.name,
      upiId: m.upiId,
      avatarUrl: m.avatarUrl,
      hasPin: Boolean(hashes[m.id]),
    })),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/rooms', (_req, res) => {
    const rooms = Object.values(store.rooms)
      .map(sanitizeRoomWithPinFlags)
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    res.json({ rooms });
  });

  app.get('/api/rooms/:roomId', (req, res) => {
    const room = store.rooms[req.params.roomId];
    if (!room) {
      res.status(404).json({ error: 'Group room not found.' });
      return;
    }
    res.json({ room: sanitizeRoomWithPinFlags(room) });
  });

  app.post('/api/rooms', (req, res) => {
    const body = req.body as {
      name?: string;
      groupType?: GroupType;
      members?: Array<{
        id?: string;
        name?: string;
        upiId?: string;
        avatarUrl?: string;
        pin?: string;
      }>;
    };
    const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!cleanName) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }
    const rawMembers = Array.isArray(body.members) ? body.members : [];
    if (rawMembers.length < 2 || rawMembers.length > 12) {
      res
        .status(400)
        .json({ error: 'A group must have between 2 and 12 members.' });
      return;
    }

    const cleanedMembers: Member[] = [];
    const newRoomPinHashes: Record<string, string> = {};
    const seenNames = new Set<string>();

    for (let i = 0; i < rawMembers.length; i++) {
      const m = rawMembers[i];
      const memberName = typeof m.name === 'string' ? m.name.trim() : '';
      const upi = typeof m.upiId === 'string' ? m.upiId.trim() : '';
      const pin = typeof m.pin === 'string' ? m.pin.trim() : '';
      if (!memberName) {
        res.status(400).json({ error: `Member #${i + 1} needs a name.` });
        return;
      }
      const nameKey = memberName.toLowerCase();
      if (seenNames.has(nameKey)) {
        res.status(400).json({
          error: `Duplicate member name "${memberName}". Give each person a unique name or nickname.`,
        });
        return;
      }
      seenNames.add(nameKey);
      if (upi && !isValidUpiId(upi)) {
        res.status(400).json({ error: `"${upi}" is not a valid UPI ID.` });
        return;
      }
      if (!/^\d{4}$/.test(pin)) {
        res.status(400).json({
          error: `Set a 4-digit PIN for "${memberName}".`,
        });
        return;
      }
      const memberId =
        typeof m.id === 'string' && m.id.trim()
          ? m.id.trim()
          : `m-${crypto.randomUUID().slice(0, 8)}`;

      const avatarUrl = isValidAvatarUrl(m.avatarUrl) ? m.avatarUrl : undefined;

      newRoomPinHashes[memberId] = hashPin(pin);
      cleanedMembers.push({
        id: memberId,
        name: memberName,
        upiId: upi || undefined,
        avatarUrl,
        hasPin: true,
      });
    }

    const validGroupTypes: GroupType[] = ['flat', 'trip', 'circle', 'dinner'];
    const groupType: GroupType =
      body.groupType && validGroupTypes.includes(body.groupType)
        ? body.groupType
        : 'circle';

    const nowIso = new Date().toISOString();
    const roomId = `room-${crypto.randomUUID().slice(0, 8)}`;
    const newRoom: Room = {
      id: roomId,
      name: cleanName,
      groupType,
      members: cleanedMembers,
      expenses: [],
      settlements: [],
      auditLogs: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.rooms[roomId] = newRoom;
    store.pinHashes[roomId] = newRoomPinHashes;
    const creatorMemberId = cleanedMembers[0].id;
    const seatToken = issueSeatToken(roomId, creatorMemberId);
    saveStore(store);

    res.status(201).json({
      room: sanitizeRoomWithPinFlags(newRoom),
      creatorMemberId,
      seatToken,
    });
  });

  app.post('/api/rooms/reset-demo', (_req, res) => {
    const seed = createSeedRoom();
    store.rooms[seed.id] = seed;
    store.pinHashes[seed.id] = createDemoPinHashes();
    for (const [token, rec] of Object.entries(store.sessionTokens)) {
      if (rec.roomId === seed.id) {
        delete store.sessionTokens[token];
      }
    }
    saveStore(store);
    const sanitized = sanitizeRoomWithPinFlags(seed);
    broadcastRoomState(sanitized);
    res.json({ room: sanitized });
  });

  app.post('/api/rooms/:roomId/verify-pin', (req, res) => {
    const room = store.rooms[req.params.roomId];
    if (!room) {
      res.status(404).json({ error: 'Group room not found.' });
      return;
    }
    const { memberId, pin } = req.body as { memberId?: string; pin?: string };
    if (!memberId || !room.members.some((m) => m.id === memberId)) {
      res.status(404).json({ valid: false, error: 'Member not found.' });
      return;
    }
    const storedHash = store.pinHashes[room.id]?.[memberId];
    if (!storedHash) {
      res.status(400).json({
        valid: false,
        error: 'Member PIN is not configured yet.',
      });
      return;
    }
    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      res.status(401).json({ valid: false, error: 'Enter a 4-digit PIN.' });
      return;
    }
    const valid = verifyPinHash(pin, storedHash);
    if (!valid) {
      res.status(401).json({ valid: false, error: 'Incorrect 4-digit PIN.' });
      return;
    }
    const seatToken = issueSeatToken(room.id, memberId);
    saveStore(store);
    res.json({ valid: true, seatToken });
  });

  app.post('/api/rooms/:roomId/actions', (req, res) => {
    const room = store.rooms[req.params.roomId];
    if (!room) {
      res.status(404).json({ error: 'Group room not found.' });
      return;
    }

    const action = req.body as RoomActionPayload;
    if (!action || typeof action.type !== 'string' || !action.actorId) {
      res.status(400).json({ error: 'Invalid action payload.' });
      return;
    }

    const roomHashes = store.pinHashes[room.id] ?? {};
    const actorHash = roomHashes[action.actorId];

    if (action.type === 'member:set_pin') {
      if (action.actorId !== action.memberId) {
        res.status(403).json({ error: 'You can only update your own PIN.' });
        return;
      }
      if (actorHash) {
        if (
          typeof action.currentPin !== 'string' ||
          !verifyPinHash(action.currentPin, actorHash)
        ) {
          res.status(401).json({ error: 'Current 4-digit PIN is incorrect.' });
          return;
        }
      }
      if (typeof action.newPin !== 'string' || !/^\d{4}$/.test(action.newPin)) {
        res.status(400).json({ error: 'PIN must be exactly 4 digits.' });
        return;
      }
    } else if (actorHash) {
      const tokenValid = isValidSeatToken(
        action.seatToken,
        room.id,
        action.actorId
      );
      const pinValid =
        typeof action.pin === 'string' && verifyPinHash(action.pin, actorHash);
      if (!tokenValid && !pinValid) {
        res.status(401).json({
          error: 'Unlock your seat with your 4-digit PIN to make changes.',
          code: 'PIN_REQUIRED',
        });
        return;
      }
    }

    const result = applyRoomAction(room, action);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    if (action.type === 'member:set_pin') {
      if (!store.pinHashes[room.id]) {
        store.pinHashes[room.id] = {};
      }
      store.pinHashes[room.id][action.memberId] = hashPin(action.newPin);
    }

    if (action.type === 'room:update') {
      if (!store.pinHashes[room.id]) {
        store.pinHashes[room.id] = {};
      }
      const nextMemberIds = new Set(result.room.members.map((m) => m.id));
      for (const existingId of Object.keys(store.pinHashes[room.id])) {
        if (!nextMemberIds.has(existingId)) {
          delete store.pinHashes[room.id][existingId];
        }
      }
      for (const [token, rec] of Object.entries(store.sessionTokens)) {
        if (rec.roomId === room.id && !nextMemberIds.has(rec.memberId)) {
          delete store.sessionTokens[token];
        }
      }
      if (action.newMemberPins) {
        for (const [memberId, pin] of Object.entries(action.newMemberPins)) {
          if (nextMemberIds.has(memberId) && /^\d{4}$/.test(pin)) {
            store.pinHashes[room.id][memberId] = hashPin(pin);
          }
        }
      }
    }

    const nextRoom = sanitizeRoomWithPinFlags(result.room);
    store.rooms[room.id] = nextRoom;
    saveStore(store);

    broadcastRoomState(nextRoom);
    res.json({ room: nextRoom });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url ?? '/ws', `http://${req.headers.host}`);
      const initialRoomId = url.searchParams.get('roomId');
      if (initialRoomId && store.rooms[initialRoomId]) {
        subscribeClient(ws, initialRoomId);
        ws.send(
          JSON.stringify({
            type: 'room:state',
            room: sanitizeRoomWithPinFlags(store.rooms[initialRoomId]),
          })
        );
      }
    } catch {
      // Ignore malformed URL query
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          roomId?: string;
        };
        if (msg.type === 'join' && msg.roomId && store.rooms[msg.roomId]) {
          subscribeClient(ws, msg.roomId);
          ws.send(
            JSON.stringify({
              type: 'room:state',
              room: sanitizeRoomWithPinFlags(store.rooms[msg.roomId]),
            })
          );
        }
      } catch {
        // Ignore malformed WS message
      }
    });

    ws.on('close', () => {
      unsubscribeClient(ws);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hisaab server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Hisaab server:', err);
  process.exit(1);
});
