import type {
  DurableObjectState,
  WebSocket as Socket,
  WebSocketPair as Pair,
  DurableObjectNamespace,
} from '@cloudflare/workers-types';
import { weeks } from './run/timer.js';

declare const WebSocketPair: typeof Pair;
export interface RoomContext {
  exports: { RunRoom: DurableObjectNamespace };
}

export interface Timeline {
  at: number | null;
  elapsed: number;
  revision: number;
  // Server time at which a pending pause takes effect.
  switchAt: number;
}
interface Room extends Timeline {
  bpm?: number; // Shared cadence in rooms created before independent metronomes.
  week: number;
  devices: string[];
  expires: number;
}

const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
// The QR fragment and device key never enter request URLs. Only the two
// original device keys can reclaim their seats after a network interruption.
const protocol = new RegExp(
  '^tempo\\.(' +
    uuid +
    ')\\.(' +
    uuid +
    ')\\.([5-8])\\.(host|join|resume)(?:\\.([6-9][0-9]|1[0-9]{2}|2[0-3][0-9]|240))?$',
);

export function connect(request: Request, ctx: RoomContext) {
  const value = request.headers.get('Sec-WebSocket-Protocol') ?? '';
  const match = protocol.exec(value);
  if (
    !match ||
    request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
    request.headers.get('Origin') !== new URL(request.url).origin
  )
    return new Response(null, { status: 403 });
  // Use the local export so the first versions upload can precede namespace creation.
  return ctx.exports.RunRoom.getByName(match[1]!).fetch('https://room/', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': value },
  });
}

export class RunRoom {
  private ctx: DurableObjectState;
  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  private sockets() {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === 1);
  }

  private update(room: Room) {
    const sockets = this.sockets();
    const { at, elapsed, revision, switchAt = 0 } = room;
    // Keep each cadence with its socket across hibernation. Older clients
    // still use the echoed bpm to drive their own audio.
    const cadence = (ws: Socket): number => ws.deserializeAttachment() ?? room.bpm ?? 180;
    for (const socket of sockets) {
      const partner = sockets.find((other) => other !== socket);
      socket.send(
        JSON.stringify({
          at,
          elapsed,
          revision,
          switchAt,
          paired: !!partner,
          bpm: cadence(socket),
          partnerBpm: partner ? cadence(partner) : null,
        }),
      );
    }
  }

  fetch(request: Request) {
    const value = request.headers.get('Sec-WebSocket-Protocol')!;
    const [, , device, week, mode, cadence] = protocol.exec(value)!;
    const { 0: client, 1: socket } = new WebSocketPair();
    const response = new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': value },
    } as ResponseInit);
    const storage = this.ctx.storage;
    let room = storage.kv.get<Room>('room');
    if (!room && mode === 'host') {
      room = {
        week: Number(week),
        devices: [device!],
        expires: Date.now() + 3600000,
        at: null,
        elapsed: 0,
        revision: 0,
        switchAt: 0,
      };
      storage.kv.put('room', room);
      this.ctx.waitUntil(storage.setAlarm(room.expires));
    }
    const reject = (reason: string) => {
      socket.accept();
      socket.close(4001, reason);
      return response;
    };
    if (!room || room.expires <= Date.now() || Number(week) !== room.week)
      return reject('Pairing expired');
    if (!room.devices.includes(device!)) {
      if (mode !== 'join' || room.devices.length !== 1) return reject('Already paired');
      room.devices.push(device!);
      storage.kv.put('room', room);
    }
    for (const old of this.ctx.getWebSockets(device!))
      old.close(4001, 'Reconnected elsewhere');
    this.ctx.acceptWebSocket(socket, [device!]);
    socket.serializeAttachment(Number(cadence ?? room.bpm ?? 180));
    this.update(room);
    return response;
  }

  webSocketMessage(socket: Socket, data: string | ArrayBuffer) {
    const storage = this.ctx.storage;
    const room = storage.kv.get<Room>('room');
    if (!room || room.expires <= Date.now() || !this.sockets().includes(socket))
      return socket.close(4001, 'Pairing expired');
    const now = Date.now();
    if (data === 'ping') {
      socket.send(JSON.stringify({ pong: now }));
      return;
    }
    if (data === 'leave') {
      this.end('Pairing ended');
      return;
    }
    const duration = weeks.find((w) => w.week === room.week)!.length * 1000;
    const position = room.elapsed + (room.at === null ? 0 : Math.max(0, now - room.at));
    // A cadence edit must not invalidate a concurrent pause or start.
    if (typeof data === 'string' && /^bpm:[0-9]{2,3}$/.test(data)) {
      const bpm = Number(data.slice(4));
      if (bpm >= 60 && bpm <= 240) socket.serializeAttachment(bpm);
      this.update(room);
      return;
    }
    // Commands explicitly name both the action and the last observed revision.
    // Simultaneous taps therefore apply once, even across reconnects.
    if (
      data === 'play:' + room.revision &&
      this.sockets().length === 2 &&
      (room.at === null || position >= duration)
    ) {
      if (position >= duration) room.elapsed = 0;
      room.switchAt = 0;
      room.at = now + (room.elapsed === 0 ? 3000 : 1000);
    } else if (data === 'pause:' + room.revision && room.at !== null) {
      // Give both audio devices time to schedule the same last sample.
      const delay = now < room.at ? 0 : Math.max(0, Math.min(350, duration - position));
      room.switchAt = now + delay;
      room.elapsed = Math.min(position + delay, duration);
      room.at = null;
    } else if (data === 'reset:' + room.revision && room.at === null) {
      room.switchAt = 0;
      room.elapsed = 0;
    } else {
      this.update(room);
      return;
    }
    room.revision++;
    storage.kv.put('room', room);
    this.update(room);
  }

  webSocketClose() {
    const room = this.ctx.storage.kv.get<Room>('room');
    if (room) this.update(room);
  }
  private end(reason: string) {
    for (const ws of this.sockets()) ws.close(4001, reason);
    this.ctx.waitUntil(this.ctx.storage.deleteAll());
  }
  alarm() {
    this.end('Pairing expired');
  }
}
