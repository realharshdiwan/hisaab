import type { GroupType, Room, RoomActionPayload } from '../types/ledger.ts';

export interface ApiErrorResult {
  ok: false;
  status: number;
  error: string;
  code?: string;
}

export interface ApiRoomResult {
  ok: true;
  room: Room;
  inviteKey?: string;
}

export interface ApiCreateRoomResult {
  ok: true;
  room: Room;
  creatorMemberId: string;
  seatToken: string;
  seatTokenExpiresAt?: number;
  inviteKey: string;
}

export interface RoomAccess {
  inviteKey?: string;
  seatToken?: string;
}

function accessHeaders(access?: RoomAccess): HeadersInit {
  return access?.seatToken ? { 'x-seat-token': access.seatToken } : {};
}

function roomQuery(access?: RoomAccess): string {
  if (!access?.inviteKey) return '';
  return `?key=${encodeURIComponent(access.inviteKey)}`;
}

async function readJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchRoomById(
  roomId: string,
  access?: RoomAccess
): Promise<ApiRoomResult | ApiErrorResult> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomId)}${roomQuery(access)}`,
      { headers: accessHeaders(access) }
    );
    const data = await readJson<{
      room?: Room;
      inviteKey?: string;
      error?: string;
      code?: string;
    }>(res);
    if (!res.ok || !data?.room) {
      return {
        ok: false,
        status: res.status,
        error: data?.error ?? 'Could not open this group.',
        code: data?.code,
      };
    }
    return { ok: true, room: data.room, inviteKey: data.inviteKey };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Unable to reach server. Check your connection.',
    };
  }
}

export async function createRemoteRoom(payload: {
  name: string;
  groupType: GroupType;
  members: Array<{
    id: string;
    name: string;
    upiId?: string;
    avatarUrl?: string;
    pin: string;
  }>;
}): Promise<ApiCreateRoomResult | ApiErrorResult> {
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await readJson<{
      room?: Room;
      creatorMemberId?: string;
      seatToken?: string;
      seatTokenExpiresAt?: number;
      inviteKey?: string;
      error?: string;
    }>(res);
    if (!res.ok || !data?.room || !data.inviteKey) {
      return {
        ok: false,
        status: res.status,
        error: data?.error ?? 'Failed to create group.',
      };
    }
    return {
      ok: true,
      room: data.room,
      creatorMemberId: data.creatorMemberId ?? data.room.members[0].id,
      seatToken: data.seatToken ?? '',
      seatTokenExpiresAt: data.seatTokenExpiresAt,
      inviteKey: data.inviteKey,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Unable to reach server. Check your connection.',
    };
  }
}

export async function dispatchRoomAction(
  roomId: string,
  action: RoomActionPayload
): Promise<ApiRoomResult | ApiErrorResult> {
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
    });
    const data = await readJson<{
      room?: Room;
      error?: string;
      code?: string;
    }>(res);
    if (!res.ok || !data?.room) {
      return {
        ok: false,
        status: res.status,
        error: data?.error ?? 'Action could not be saved.',
        code: data?.code,
      };
    }
    return { ok: true, room: data.room };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'You are offline. Reconnect to make changes.',
    };
  }
}

export async function verifyMemberPin(
  roomId: string,
  memberId: string,
  pin: string,
  inviteKey: string
): Promise<{
  valid: boolean;
  seatToken?: string;
  expiresAt?: number;
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomId)}/verify-pin`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId, pin, inviteKey }),
      }
    );
    const data = await readJson<{
      valid?: boolean;
      seatToken?: string;
      expiresAt?: number;
      error?: string;
    }>(res);
    return {
      valid: Boolean(res.ok && data?.valid),
      seatToken: data?.seatToken,
      expiresAt: data?.expiresAt,
      error: data?.error,
    };
  } catch {
    return { valid: false, error: 'Unable to verify PIN right now.' };
  }
}

export async function logoutSeat(
  roomId: string,
  seatToken: string
): Promise<void> {
  try {
    await fetch(`/api/rooms/${encodeURIComponent(roomId)}/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seatToken }),
    });
  } catch {
    // Best-effort revoke; the token still expires on its own.
  }
}

export function subscribeToRoomSocket(
  roomId: string,
  access: RoomAccess,
  onRoomUpdate: (room: Room) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  let closed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ roomId });
    if (access.inviteKey) params.set('key', access.inviteKey);
    if (access.seatToken) params.set('token', access.seatToken);
    const wsUrl = `${protocol}//${window.location.host}/ws?${params.toString()}`;
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      socket?.send(
        JSON.stringify({
          type: 'join',
          roomId,
          key: access.inviteKey,
          token: access.seatToken,
        })
      );
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          room?: Room;
        };
        if (msg.type === 'room:state' && msg.room && msg.room.id === roomId) {
          onRoomUpdate(msg.room);
        }
      } catch {
        // Ignore malformed WS payload
      }
    };

    socket.onclose = () => {
      if (closed) return;
      reconnectTimer = window.setTimeout(connect, 1800);
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
    }
    socket?.close();
  };
}
