import type { Timeline } from '../room.js';
import { encode } from './qr.js';

export function drawInvite(link: HTMLAnchorElement, room: string, week: number) {
  link.href = location.origin + '/#pair=' + room + '.' + week;
  const qr = encode(link.href, { border: 4, ecc: 'M' });
  const canvas = link.querySelector('canvas')!;
  canvas.width = canvas.height = qr.size * 8;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'black';
  qr.data.forEach((row, y) =>
    row.forEach((dot, x) => {
      if (dot) ctx.fillRect(x * 8, y * 8, 8, 8);
    }),
  );
}

interface Snapshot extends Timeline {
  paired: boolean;
}

// Use a monotonic clock on each phone. A ping estimates the server's time
// halfway through the round trip, even if the phones have different clocks.
export class Pair {
  private socket?: WebSocket;
  private device = crypto.randomUUID();
  private retry?: number;
  private heartbeat?: number;
  private offset = 0;
  private sent: number | undefined;
  private received = 0;
  private retries = 0;
  private state?: Snapshot;
  private synced = false;

  get connected() {
    return this.socket?.readyState === WebSocket.OPEN && this.synced;
  }
  get paired() {
    return this.connected && !!this.state?.paired;
  }
  get running() {
    return this.state?.at != null;
  }

  connect(
    room: string,
    week: number,
    mode: 'host' | 'join',
    update: (changed: boolean) => void,
    end: (reason: string) => void,
  ) {
    const open = () => {
      const url = new URL('/pair', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const role = this.state ? 'resume' : mode;
      const socket = new WebSocket(
        url,
        'tempo.' + room + '.' + this.device + '.' + week + '.' + role,
      );
      this.socket = socket;
      this.sent = undefined;
      this.received = performance.now();
      socket.onopen = () => this.ping();
      socket.onmessage = (event) => {
        const message: Snapshot | { pong: number } = JSON.parse(event.data);
        this.received = performance.now();
        this.retries = 0;
        if ('pong' in message) {
          if (this.sent === undefined) return;
          const roundTrip = this.received - this.sent;
          this.sent = undefined;
          // Discard responses delayed by background tab suspension.
          if (roundTrip > 1500) {
            this.ping();
            return;
          }
          this.offset = message.pong - this.received + roundTrip / 2;
          const first = !this.synced;
          this.synced = true;
          if (this.state) update(first);
        } else {
          const changed = message.revision !== this.state?.revision;
          this.state = message;
          if (this.synced) update(changed);
        }
      };
      socket.onclose = (event) => {
        this.synced = false;
        if (event.code === 4001 || (!this.state && this.retries >= 2)) {
          end(event.reason || 'Could not pair. Check your connection.');
          return;
        }
        update(false);
        this.retry = window.setTimeout(open, Math.min(1000 * 2 ** this.retries++, 8000));
      };
    };
    open();
    this.heartbeat = window.setInterval(() => this.ping(), 10000);
    document.addEventListener('visibilitychange', this.ping);
    window.addEventListener('online', this.ping);
  }

  private ping = () => {
    const now = performance.now();
    if (now - this.received > 25000) {
      this.socket?.close();
    } else if (this.socket?.readyState === WebSocket.OPEN && this.sent === undefined) {
      this.sent = now;
      this.socket.send('ping');
    }
  };

  position() {
    if (!this.state) return 0;
    const { at, elapsed } = this.state;
    if (at === null) return elapsed / 1000;
    const delta = performance.now() + this.offset - at;
    // Only the initial count-in can have a negative position.
    return (elapsed + (elapsed ? Math.max(0, delta) : delta)) / 1000;
  }

  resumeDelay() {
    if (!this.state?.at || !this.state.elapsed) return 0;
    return Math.max(0, this.state.at - performance.now() - this.offset);
  }

  send(action: 'play' | 'pause' | 'reset') {
    if (this.connected && this.state) this.socket!.send(action + ':' + this.state.revision);
  }

  close() {
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    document.removeEventListener('visibilitychange', this.ping);
    window.removeEventListener('online', this.ping);
    if (!this.socket) return;
    this.socket.onmessage = this.socket.onclose = this.socket.onopen = null;
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send('leave');
    this.socket.close();
  }
}
