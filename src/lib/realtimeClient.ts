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
}

export interface ApiCreateRoomResult {
  ok: true;
  room: Room;
  creatorMemberId: string;
  seatToken: string;
}

export async function fetchAllRooms(): Promise<Room[] | null> {
  try {
    const res = await fetch('/api/rooms');
    if (!res.ok) return null;
    const data = (await res.json()) as { rooms?: Room[] };
    return Array.isArray(data.rooms) ? data.rooms : null;
  } catch {
    return null;
  }
}

export async function fetchRoomById(roomId: string): Promise<Room | null> {
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { room?: Room };
    return data.room ?? null;
  } catch {
    return null;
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
    const data = (await res.json()) as {
      room?: Room;
      creatorMemberId?: string;
      seatToken?: string;
      error?: string;
    };
    if (!res.ok || !data.room) {
      return {
        ok: false,
        status: res.status,
        error: data.error ?? 'Failed to create group.',
      };
    }
    return {
      ok: true,
      room: data.room,
      creatorMemberId: data.creatorMemberId ?? data.room.members[0].id,
      seatToken: data.seatToken ?? '',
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
    const data = (await res.json()) as {
      room?: Room;
      error?: string;
      code?: string;
    };
    if (!res.ok || !data.room) {
      return {
        ok: false,
        status: res.status,
        error: data.error ?? 'Action could not be saved.',
        code: data.code,
      };
    }
    return { ok: true, room: data.room };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Network unavailable. Could not sync action.',
    };
  }
}

export async function verifyMemberPin(
  roomId: string,
  memberId: string,
  pin: string
): Promise<{ valid: boolean; seatToken?: string; error?: string }> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomId)}/verify-pin`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId, pin }),
      }
    );
    const data = (await res.json()) as {
      valid?: boolean;
      seatToken?: string;
      error?: string;
    };
    return {
      valid: Boolean(res.ok && data.valid),
      seatToken: data.seatToken,
      error: data.error,
    };
  } catch {
    return { valid: false, error: 'Unable to verify PIN right now.' };
  }
}

export async function resetDemoRoomRemote(): Promise<Room | null> {
  try {
    const res = await fetch('/api/rooms/reset-demo', { method: 'POST' });
    if (!res.ok) return null;
    const data = (await res.json()) as { room?: Room };
    return data.room ?? null;
  } catch {
    return null;
  }
}

export function subscribeToRoomSocket(
  roomId: string,
  onRoomUpdate: (room: Room) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  let closed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?roomId=${encodeURIComponent(
      roomId
    )}`;
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      socket?.send(JSON.stringify({ type: 'join', roomId }));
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
