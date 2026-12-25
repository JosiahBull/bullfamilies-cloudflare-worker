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
  partnerBpm: number | null;
}

// Use a monotonic clock on each phone. A ping estimates the server's time
// halfway through the round trip, even if the phones have different clocks.
export class Pair {
  private socket?: WebSocket;
  private cadence = 180;
  private device = crypto.randomUUID();
  private retry?: number;
  private heartbeat?: number;
  private offset = 0;
  private samples: { rtt: number; offset: number }[] = [];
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
    bpm: number,
    mode: 'host' | 'join',
    update: (changed: boolean) => void,
    end: (reason: string) => void,
  ) {
    this.cadence = bpm;
    const open = () => {
      const initial = this.cadence;
      const url = new URL('/pair', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const role = this.state ? 'resume' : mode;
      const socket = new WebSocket(
        url,
        'tempo.' + room + '.' + this.device + '.' + week + '.' + role + '.' + initial,
      );
      this.socket = socket;
      this.samples = [];
      this.sent = undefined;
      this.received = performance.now();
      socket.onopen = () => {
        if (this.cadence !== initial) this.setBpm(this.cadence);
        this.ping();
      };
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
          // Warm up with a burst, then keep the median of the three fastest
          // recent round trips. A single delayed packet cannot move the beat.
          this.samples.push({
            rtt: roundTrip,
            offset: message.pong - this.received + roundTrip / 2,
          });
          if (this.samples.length > 7) this.samples.shift();
          if (this.samples.length < 5) this.ping();
          if (this.samples.length < 3) return;
          const fastest = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
          this.offset = fastest.map((s) => s.offset).sort((a, b) => a - b)[1]!;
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
    this.heartbeat = window.setInterval(() => this.ping(), 5000);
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

  get bpm() {
    return this.cadence;
  }

  get partnerBpm() {
    return this.paired ? this.state?.partnerBpm : null;
  }

  setBpm(bpm: number) {
    this.cadence = bpm;
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send('bpm:' + bpm);
  }

  // Express all deadlines in local performance-clock seconds.
  get timing() {
    if (!this.state) return;
    const { at, elapsed, switchAt } = this.state;
    const start = at === null ? null : (at - this.offset) / 1000;
    return { start, elapsed: elapsed / 1000, change: (switchAt - this.offset) / 1000 };
  }

  position() {
    const timing = this.timing;
    if (!timing) return 0;
    const { start, elapsed, change } = timing;
    const now = performance.now() / 1000;
    if (start === null) return Math.max(0, elapsed - Math.max(0, change - now));
    return elapsed ? elapsed + Math.max(0, now - start) : now - start;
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
