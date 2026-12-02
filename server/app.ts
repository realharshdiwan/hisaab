import crypto from 'node:crypto';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import helmet from 'helmet';
import { isValidAvatarUrl } from '../src/lib/avatar.ts';
import { applyRoomAction } from '../src/lib/roomEngine.ts';
import { DEMO_ROOM_ID } from '../src/lib/seed.ts';
import { isValidUpiId } from '../src/lib/upi.ts';
import type { GroupType, Member, Room, RoomActionPayload } from '../src/types/ledger.ts';
import {
  actionLimiter,
  checkPinRateLimit,
  clearPinFailures,
  createRoomLimiter,
  hashPin,
  issueToken,
  recordPinFailure,
  safeEqual,
  verifyPinHash,
} from './security.ts';
import { newInviteKey, sessionTtlMs, type Store } from './store.ts';
import {
  actionSchema,
  createRoomSchema,
  logoutSchema,
  verifyPinSchema,
  zodErrorMessage,
} from './validation.ts';

const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_NAME_LENGTH = 40;

export interface ApiOptions {
  store: Store;
  onRoomUpdate: (room: Room) => void;
}

function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export function sanitizeRoom(
  room: Room,
  pinHashes: Record<string, string>
): Room {
  return {
    ...room,
    members: room.members.map((m) => ({
      id: m.id,
      name: m.name,
      upiId: m.upiId,
      avatarUrl: m.avatarUrl,
      hasPin: Boolean(pinHashes[m.id]),
    })),
  };
}

function newMemberId(): string {
  return `m-${crypto.randomUUID().slice(0, 8)}`;
}

function sendError(
  res: Response,
  status: number,
  error: string,
  code?: string
): void {
  res.status(status).json(code ? { error, code } : { error });
}

function tooManyRequests(res: Response, retryAfterSec: number): void {
  res.setHeader('Retry-After', String(retryAfterSec));
  sendError(
    res,
    429,
    `Too many attempts. Try again in ${Math.ceil(retryAfterSec / 60)} min.`,
    'RATE_LIMITED'
  );
}

export function createApiApp({ store, onRoomUpdate }: ApiOptions) {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      contentSecurityPolicy: IS_PROD
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://fonts.googleapis.com',
              ],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'", 'wss:', 'ws:'],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              frameAncestors: ["'none'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, store: store.kind });
  });

  app.post('/api/rooms', async (req, res, next) => {
    try {
      const limit = createRoomLimiter.check(
        `create|${clientIp(req)}`,
        10,
        60 * 60 * 1000
      );
      if (!limit.allowed) {
        tooManyRequests(res, limit.retryAfterSec);
        return;
      }

      const parsed = createRoomSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, zodErrorMessage(parsed.error));
        return;
      }

      const body = parsed.data;
      const cleanedMembers: Member[] = [];
      const pinHashes: Record<string, string> = {};
      const seenNames = new Set<string>();
      const seenIds = new Set<string>();

      for (const raw of body.members) {
        const name = raw.name.trim();
        const id = (raw.id ?? newMemberId()).trim();
        if (seenIds.has(id)) {
          sendError(res, 400, 'Every member must have a unique id.');
          return;
        }
        seenIds.add(id);
        if (seenNames.has(name.toLowerCase())) {
          sendError(
            res,
            400,
            `Duplicate member name "${name}". Give each person a unique name or nickname.`
          );
          return;
        }
        seenNames.add(name.toLowerCase());

        const upi = raw.upiId?.trim();
        if (upi && !isValidUpiId(upi)) {
          sendError(res, 400, `"${upi}" is not a valid UPI ID.`);
          return;
        }
        const avatarUrl =
          raw.avatarUrl && isValidAvatarUrl(raw.avatarUrl)
            ? raw.avatarUrl
            : undefined;

        cleanedMembers.push({
          id,
          name,
          upiId: upi || undefined,
          avatarUrl,
          hasPin: true,
        });
        pinHashes[id] = hashPin(raw.pin);
      }

      const now = new Date().toISOString();
      const creatorMemberId = cleanedMembers[0].id;
      const room: Room = {
        id: `room-${crypto.randomUUID()}`,
        name: body.name,
        groupType: body.groupType as GroupType,
        ownerId: creatorMemberId,
        members: cleanedMembers,
        expenses: [],
        settlements: [],
        auditLogs: [],
        createdAt: now,
        updatedAt: now,
      };
      const inviteKey = newInviteKey();
      await store.saveRoom({ room, inviteKey, pinHashes });

      const seatToken = issueToken();
      const expiresAt = Date.now() + sessionTtlMs();
      await store.createSession(seatToken, {
        roomId: room.id,
        memberId: creatorMemberId,
        expiresAt,
      });

      res.status(201).json({
        room: sanitizeRoom(room, pinHashes),
        creatorMemberId,
        seatToken,
        seatTokenExpiresAt: expiresAt,
        inviteKey,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/rooms/:roomId', async (req, res, next) => {
    try {
      const record = await store.getRoom(req.params.roomId);
      if (!record) {
        sendError(res, 404, 'Group room not found.');
        return;
      }

      const providedKey =
        typeof req.query.key === 'string' ? req.query.key : '';
      const token = req.header('x-seat-token') ?? '';
      const session = token ? await store.getSession(token) : null;
      const tokenValid =
        Boolean(session) &&
        session?.roomId === record.room.id &&
        record.room.members.some((m) => m.id === session?.memberId);
      const keyValid =
        providedKey.length > 0 && safeEqual(providedKey, record.inviteKey);

      if (!tokenValid && !keyValid) {
        sendError(
          res,
          401,
          'This invite link is missing or invalid. Ask the group owner for a fresh link.',
          'INVITE_REQUIRED'
        );
        return;
      }

      res.json({
        room: sanitizeRoom(record.room, record.pinHashes),
        inviteKey: tokenValid ? record.inviteKey : undefined,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/rooms/:roomId/verify-pin', async (req, res, next) => {
    try {
      const parsed = verifyPinSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, zodErrorMessage(parsed.error));
        return;
      }
      const { memberId, pin, inviteKey } = parsed.data;

      const record = await store.getRoom(req.params.roomId);
      if (!record) {
        sendError(res, 404, 'Group room not found.');
        return;
      }
      if (!safeEqual(inviteKey, record.inviteKey)) {
        sendError(
          res,
          401,
          'This invite link is missing or invalid. Ask the group owner for a fresh link.',
          'INVITE_REQUIRED'
        );
        return;
      }
      const member = record.room.members.find((m) => m.id === memberId);
      if (!member) {
        sendError(res, 404, 'Member not found.');
        return;
      }

      const ip = clientIp(req);
      const limit = await checkPinRateLimit(
        store,
        ip,
        record.room.id,
        memberId
      );
      if (!limit.allowed) {
        tooManyRequests(res, limit.retryAfterSec);
        return;
      }

      const storedHash = record.pinHashes[memberId];
      if (!storedHash) {
        sendError(
          res,
          400,
          'This seat does not have a PIN yet. Ask the group owner to set one.'
        );
        return;
      }
      if (!verifyPinHash(pin, storedHash)) {
        await recordPinFailure(store, ip, record.room.id, memberId);
        sendError(res, 401, 'Incorrect 4-digit PIN.');
        return;
      }

      await clearPinFailures(store, ip, record.room.id, memberId);
      const seatToken = issueToken();
      const expiresAt = Date.now() + sessionTtlMs();
      await store.createSession(seatToken, {
        roomId: record.room.id,
        memberId,
        expiresAt,
      });
      res.json({ valid: true, seatToken, expiresAt });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/rooms/:roomId/actions', async (req, res, next) => {
    try {
      const limit = actionLimiter.check(
        `action|${clientIp(req)}`,
        300,
        60 * 1000
      );
      if (!limit.allowed) {
        tooManyRequests(res, limit.retryAfterSec);
        return;
      }

      const record = await store.getRoom(req.params.roomId);
      if (!record) {
        sendError(res, 404, 'Group room not found.');
        return;
      }
      if (record.room.id === DEMO_ROOM_ID) {
        sendError(
          res,
          403,
          'The demo group is read-only. Create your own group to start adding bills.',
          'DEMO_READ_ONLY'
        );
        return;
      }

      const parsed = actionSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, zodErrorMessage(parsed.error));
        return;
      }
      const action = parsed.data as unknown as RoomActionPayload;
      const room = record.room;
      const pinHashes = { ...record.pinHashes };
      const actorHash = pinHashes[action.actorId];

      if (action.type === 'member:set_pin') {
        if (action.actorId !== action.memberId) {
          sendError(res, 403, 'You can only update your own PIN.');
          return;
        }
        if (actorHash && !verifyPinHash(action.currentPin ?? '', actorHash)) {
          sendError(res, 401, 'Current 4-digit PIN is incorrect.');
          return;
        }
      } else if (actorHash) {
        const session = action.seatToken
          ? await store.getSession(action.seatToken)
          : null;
        const tokenValid =
          Boolean(session) &&
          session?.roomId === room.id &&
          session?.memberId === action.actorId;
        const pinValid = action.pin
          ? verifyPinHash(action.pin, actorHash)
          : false;
        if (!tokenValid && !pinValid) {
          sendError(
            res,
            401,
            'Unlock your seat with your 4-digit PIN to make changes.',
            'PIN_REQUIRED'
          );
          return;
        }
      }

      const result = applyRoomAction(room, action);
      if (!result.ok) {
        sendError(res, result.status, result.error);
        return;
      }

      if (action.type === 'member:set_pin') {
        pinHashes[action.memberId] = hashPin(action.newPin);
        await store.deleteSessionsForMember(room.id, action.memberId, action.seatToken);
      }

      if (action.type === 'room:update') {
        const nextMemberIds = new Set(result.room.members.map((m) => m.id));
        for (const existingId of Object.keys(pinHashes)) {
          if (!nextMemberIds.has(existingId)) {
            delete pinHashes[existingId];
            await store.deleteSessionsForMember(room.id, existingId);
          }
        }
        for (const [memberId, pin] of Object.entries(
          action.newMemberPins ?? {}
        )) {
          if (nextMemberIds.has(memberId) && /^\d{4}$/.test(pin)) {
            pinHashes[memberId] = hashPin(pin);
          }
        }
      }

      const nextRoom = sanitizeRoom(result.room, pinHashes);
      await store.saveRoom({
        room: nextRoom,
        inviteKey: record.inviteKey,
        pinHashes,
      });
      onRoomUpdate(nextRoom);
      res.json({ room: nextRoom });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/rooms/:roomId/logout', async (req, res, next) => {
    try {
      const parsed = logoutSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, zodErrorMessage(parsed.error));
        return;
      }
      const session = await store.getSession(parsed.data.seatToken);
      if (session && session.roomId === req.params.roomId) {
        await store.deleteSession(parsed.data.seatToken);
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', (_req, res) => {
    sendError(res, 404, 'API endpoint not found.');
  });

  app.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (
        error instanceof SyntaxError &&
        typeof (error as { body?: unknown }).body !== 'undefined'
      ) {
        sendError(res, 400, 'Malformed JSON request body.');
        return;
      }
      console.error('[api] Unhandled error:', error);
      sendError(res, 500, 'Something went wrong. Please try again.');
    }
  );

  return app;
}

export { MAX_NAME_LENGTH };
