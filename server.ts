import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { createSeedRoom, DEMO_INVITE_KEY, DEMO_MEMBER_PINS, DEMO_ROOM_ID } from './src/lib/seed.ts';
import type { Room } from './src/types/ledger.ts';
import { createApiApp, sanitizeRoom } from './server/app.ts';
import { hashPin, safeEqual } from './server/security.ts';
import { createStore, type Store } from './server/store.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

/**
 * The demo room is public and read-only. It is seeded once and always uses the
 * same invite key so every device can open it, while real groups get a random
 * 24-byte key.
 */
async function ensureDemoRoom(store: Store): Promise<void> {
  const existing = await store.getRoom(DEMO_ROOM_ID);
  const room = existing?.room ?? createSeedRoom();
  const pinHashes = { ...(existing?.pinHashes ?? {}) };
  let changed = !existing || existing.inviteKey !== DEMO_INVITE_KEY;

  for (const [memberId, pin] of Object.entries(DEMO_MEMBER_PINS)) {
    if (!pinHashes[memberId]) {
      pinHashes[memberId] = hashPin(pin);
      changed = true;
    }
  }

  if (changed) {
    await store.saveRoom({
      room,
      inviteKey: DEMO_INVITE_KEY,
      pinHashes,
    });
  }
}

interface AuthorizedRoom {
  room: Room;
  inviteKey: string;
  pinHashes: Record<string, string>;
}

async function authorizeRoom(
  store: Store,
  roomId: string,
  inviteKey: string | undefined,
  seatToken: string | undefined
): Promise<AuthorizedRoom | null> {
  const record = await store.getRoom(roomId);
  if (!record) return null;

  if (seatToken) {
    const session = await store.getSession(seatToken);
    if (
      session &&
      session.roomId === roomId &&
      record.room.members.some((m) => m.id === session.memberId)
    ) {
      return record;
    }
  }

  if (
    inviteKey &&
    inviteKey.length > 0 &&
    safeEqual(inviteKey, record.inviteKey)
  ) {
    return record;
  }

  return null;
}

async function startServer() {
  const store = await createStore();
  await ensureDemoRoom(store);

  const app = express();
  const server = http.createServer(app);

  const roomSubscribers = new Map<string, Set<WebSocket>>();

  const unsubscribe = (ws: WebSocket): void => {
    for (const clients of roomSubscribers.values()) {
      clients.delete(ws);
    }
  };

  const subscribe = (ws: WebSocket, roomId: string): void => {
    unsubscribe(ws);
    let clients = roomSubscribers.get(roomId);
    if (!clients) {
      clients = new Set<WebSocket>();
      roomSubscribers.set(roomId, clients);
    }
    clients.add(ws);
  };

  const broadcastRoomState = (room: Room): void => {
    const clients = roomSubscribers.get(room.id);
    if (!clients || clients.size === 0) return;
    const payload = JSON.stringify({ type: 'room:state', room });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  };

  app.use(createApiApp({ store, onRoomUpdate: broadcastRoomState }));

  if (!IS_PROD) {
    // Create the HTTP server first so Vite's HMR WebSocket can share it. This
    // avoids the orphaned ws://localhost:24678 failures in development.
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '1h', index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const wss = new WebSocketServer({ noServer: true });

  // Only claim upgrades for /ws. Vite's HMR websocket uses the same HTTP server
  // in development and handles its own upgrade requests.
  server.on('upgrade', (req, socket, head) => {
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      if (pathname !== '/ws') return;
    } catch {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    let joinedRoomId: string | null = null;

    const join = async (
      roomId: string,
      inviteKey?: string,
      seatToken?: string
    ): Promise<void> => {
      try {
        const record = await authorizeRoom(
          store,
          roomId,
          inviteKey,
          seatToken
        );
        if (!record) {
          ws.send(
            JSON.stringify({
              type: 'error',
              error: 'This invite link is missing or invalid.',
            })
          );
          return;
        }
        joinedRoomId = record.room.id;
        subscribe(ws, record.room.id);
        ws.send(
          JSON.stringify({
            type: 'room:state',
            room: sanitizeRoom(record.room, record.pinHashes),
          })
        );
      } catch (error) {
        console.error('[ws] Failed to join room:', error);
        ws.send(
          JSON.stringify({ type: 'error', error: 'Could not join this room.' })
        );
      }
    };

    try {
      const url = new URL(req.url ?? '/ws', `http://${req.headers.host}`);
      const roomId = url.searchParams.get('roomId');
      if (roomId) {
        void join(
          roomId,
          url.searchParams.get('key') ?? undefined,
          url.searchParams.get('token') ?? undefined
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
          key?: string;
          token?: string;
        };
        if (msg.type === 'join' && msg.roomId) {
          void join(msg.roomId, msg.key, msg.token);
        }
      } catch {
        // Ignore malformed WS message
      }
    });

    ws.on('close', () => {
      if (joinedRoomId) {
        roomSubscribers.get(joinedRoomId)?.delete(ws);
      }
      unsubscribe(ws);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Hisaab server listening on http://localhost:${PORT} (store: ${store.kind})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start Hisaab server:', err);
  process.exit(1);
});
