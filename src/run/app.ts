import { Playback } from './playback.js';
import { invitation, scan } from './scan.js';
import { Pair, drawInvite } from './pair.js';
import { clock, interval, weeks, track } from './timer.js';

// Supplied by the build so Start needs no network requests or async decoding.
declare const cues: [string, string, string];
function decode(value: string) {
  return new Int16Array(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)).buffer);
}
const voices: [Int16Array, Int16Array, Int16Array] = [
  decode(cues[0]),
  decode(cues[1]),
  decode(cues[2]),
];
const audio = document.querySelector('audio')!;
const start = document.querySelector<HTMLButtonElement>('#start')!;
const reset = document.querySelector<HTMLButtonElement>('#reset')!;
const input = document.querySelector<HTMLInputElement>('#bpm')!;
const slower = document.querySelector<HTMLButtonElement>('#slower')!;
const faster = document.querySelector<HTMLButtonElement>('#faster')!;
const error = document.querySelector<HTMLElement>('[role=alert]')!;
const play = 'M6 4v16l13-8Z';
const pause = 'M6 5h3v14H6zM15 5h3v14h-3z';
let bpm = 180;
let loadedBpm = 0;
let started = false;
let playback: Playback | undefined;
let displayTimer: number | undefined;
let checkTimer: number | undefined;
const metronomeStatus = document.querySelector<HTMLElement>('#metronome-status')!;
let stopScan: (() => void) | undefined;
const scanner = document.querySelector<HTMLButtonElement>('#scan')!;
const video = document.querySelector('video')!;
let pair: Pair | undefined;

let blocked = false;
let together = false;
const pairing = document.querySelector<HTMLDialogElement>('#pairing')!;
const pairButton = document.querySelector<HTMLButtonElement>('#pair')!;
const instructions = document.querySelector('#instructions')!;
const invite = document.querySelector<HTMLAnchorElement>('#invite')!;
const join = document.querySelector<HTMLButtonElement>('#join')!;
const keep = document.querySelector<HTMLButtonElement>('#keep')!;
const leave = document.querySelector<HTMLButtonElement>('#leave')!;

const picker = document.querySelector('details')!;
const summary = picker.querySelector('summary')!;
const options = document.querySelector('#weeks')!;
const weekButtons: HTMLButtonElement[] = [];
const arcs = document.querySelector('#arcs')!;
let plan: (typeof weeks)[number] = weeks[0];

function drawRounds(rounds: number) {
  arcs.replaceChildren();
  const step = 360 / rounds;
  for (let i = 0; i < rounds; i++) {
    const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    arc.setAttribute('cx', '180');
    arc.setAttribute('cy', '180');
    arc.setAttribute('r', '173');
    arc.setAttribute('pathLength', '360');
    if (rounds > 1) arc.setAttribute('stroke-dasharray', `${step - 6} ${360 - step + 6}`);
    arc.setAttribute('transform', `rotate(${3 + i * step} 180 180)`);
    arcs.append(arc);
  }
}
for (let i = 0; i < 60; i++) {
  const tick = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  tick.setAttribute('d', i % 5 === 0 ? 'M180 23v11' : 'M180 23v5');
  tick.setAttribute('transform', `rotate(${i * 6} 180 180)`);
  document.querySelector('#ticks')!.append(tick);
}

function selectWeek(selected: typeof plan) {
  plan = selected;

  if (audio.src) {
    const old = audio.src;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(old);
    loadedBpm = 0;
  }
  started = false;
  drawRounds(plan.rounds);
  summary.querySelector('span')!.textContent = 'Week ' + plan.week;
  document.querySelector('#effort')!.textContent = plan.walk ? '5/10 effort' : '≤5/10 effort';
  for (const button of weekButtons) {
    button.setAttribute('aria-pressed', String(button.value === String(plan.week)));
  }
  render();
}

for (const week of weeks) {
  const button = document.createElement('button');
  button.type = 'button';
  button.value = String(week.week);
  const title = document.createElement('strong');
  title.textContent = 'Week ' + week.week;
  const total = document.createElement('span');
  total.textContent = week.length / 60 + ' min';
  const description = week.walk
    ? clock(week.run) + ' run · ' + clock(week.walk) + ' walk'
    : 'Continuous run';
  button.append(title, description, total);
  button.onclick = () => {
    picker.open = false;
    summary.focus();
    if (week === plan) return;
    selectWeek(week);
    try {
      localStorage.setItem('week', button.value);
    } catch {
      /* Storage is optional. */
    }
  };
  options.append(button);
  weekButtons.push(button);
}
document.addEventListener('click', (event) => {
  if (!picker.contains(event.target as Node)) picker.open = false;
});
picker.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    picker.open = false;
    summary.focus();
  }
});
picker.addEventListener('focusout', (event) => {
  if (event.relatedTarget instanceof Node && !picker.contains(event.relatedTarget))
    picker.open = false;
});

function render() {
  const position = pair?.position() ?? audio.currentTime;
  const time = Math.max(0, position);
  const state = interval(time, plan);
  const finished = time >= plan.length;
  const timing = pair?.timing;
  const pendingPause = timing?.start === null && timing.change > performance.now() / 1000;
  const playing = pair ? pair.running || pendingPause : !audio.paused;
  const counting = playing && position < 0;
  clearTimeout(displayTimer);
  if (pair && playing && !finished) {
    // Wake at the next room-clock second, independent of media timeupdate.
    let delay = Math.floor(position) + 1 - position;
    if (pendingPause) delay = Math.min(delay, timing.change - performance.now() / 1000);
    if (timing?.start && timing.elapsed)
      delay += Math.max(0, timing.start - performance.now() / 1000);
    displayTimer = window.setTimeout(render, Math.ceil(delay * 1000));
  }
  pairButton.disabled = !pair && started && !finished;
  start.disabled =
    !!pair && (pendingPause || !pair.connected || ((!playing || finished) && !pair.paired));
  reset.disabled = !!pair && !pair.connected;
  const phase = document.querySelector('#phase')!;
  const label = counting ? 'Get ready' : state.phase;
  if (phase.textContent !== label) phase.textContent = label;
  const countdown = document.querySelector('#time')!;
  countdown.textContent = counting ? String(Math.ceil(-position)) : clock(state.remaining);
  countdown.classList.toggle('long', state.remaining >= 600);
  document.querySelector('#next')!.textContent = finished
    ? state.next
    : plan.walk
      ? 'Next · ' + state.next
      : 'Slow down as needed';
  document.querySelector('#round')!.textContent = plan.walk
    ? `Round ${state.round} of ${plan.rounds}`
    : 'Continuous';
  document.querySelector('#total')!.textContent =
    clock(Math.max(0, Math.ceil(plan.length - time))) + ' left';
  for (const [i, arc] of Array.from(arcs.children).entries()) {
    arc.classList.toggle('active', i < state.round);
  }
  start.querySelector('span')!.textContent = blocked
    ? 'Enable audio'
    : finished
      ? 'Start again'
      : playing
        ? 'Pause'
        : started
          ? 'Resume'
          : 'Start workout';
  document.querySelector('#symbol')!.setAttribute('d', playing && !finished ? pause : play);
  reset.hidden = !started || playing || finished;
  const locked = !!pair || (started && !finished);
  document.querySelector('#locked')!.textContent = pair
    ? 'Unpair to switch weeks.'
    : 'Reset or finish this workout to switch weeks.';
  document.querySelector<HTMLElement>('#locked')!.hidden = !locked;
  for (const button of weekButtons)
    button.disabled = locked && button.value !== String(plan.week);
}

function loadTrack() {
  const old = audio.src;
  audio.src = URL.createObjectURL(track(bpm, voices, plan));
  if (old) URL.revokeObjectURL(old);
  loadedBpm = bpm;
}
async function begin() {
  error.hidden = true;
  try {
    if (loadedBpm !== bpm) {
      const position = audio.currentTime;
      loadTrack();
      if (position > 0) audio.currentTime = position;
    }
    started = true;
    blocked = false;
    await audio.play();
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return;
    loadedBpm = 0;
    error.textContent = 'Audio could not start. Tap to try again.';
    error.hidden = false;
  }
  render();
}

start.onclick = () => {
  if (pair) {
    // Some browsers leave the context suspended until the start gesture.
    // Unlock it and send play in the same tap, unless already in motion.
    if (playback?.context.state !== 'running') {
      enableSound();
      if (pair.running) return;
    }
    pair.send(pair.running && pair.position() < plan.length ? 'pause' : 'play');
    return;
  }
  if (audio.currentTime >= plan.length) audio.currentTime = 0;
  else if (!audio.paused) {
    audio.pause();
    return;
  }
  void begin();
};
reset.onclick = () => {
  if (pair) {
    pair.send('reset');
    return;
  }
  audio.pause();
  audio.currentTime = 0;
  started = false;
  render();
};
for (const event of ['play', 'pause', 'ended', 'timeupdate', 'seeked'])
  audio.addEventListener(event, render);
document.addEventListener('visibilitychange', render);

function showSync() {
  const other = pair?.partnerBpm;
  metronomeStatus.hidden = other == null;
  const label = other == null ? '' : other === bpm ? 'In sync' : 'Not in sync';
  if (metronomeStatus.textContent !== label) metronomeStatus.textContent = label;
  metronomeStatus.classList.toggle('matched', other === bpm);
}

function adjust(value: number) {
  bpm = Number.isFinite(value) ? Math.min(240, Math.max(60, Math.round(value))) : bpm;
  input.value = String(bpm);
  slower.disabled = bpm === 60;
  faster.disabled = bpm === 240;
  if (pair && pair.bpm !== bpm) {
    pair.setBpm(bpm);
    showSync();
    if (pair.running && playback?.context.state === 'running')
      playback.sync(pair, voices, plan, true);
  }
  try {
    localStorage.setItem('bpm', input.value);
  } catch {
    /* Private storage may be disabled. */
  }
  if (!audio.paused && started && audio.currentTime < plan.length && bpm !== loadedBpm)
    void begin();
}
try {
  const savedWeek = Number(localStorage.getItem('week'));
  plan = weeks.find((w) => w.week === savedWeek) ?? weeks[0];
  adjust(Number(localStorage.getItem('bpm') || 180));
} catch {
  /* Use the default. */
}
slower.onclick = () => adjust(bpm - 1);
faster.onclick = () => adjust(bpm + 1);
input.onfocus = () => input.select();
input.onchange = () => adjust(input.valueAsNumber);
input.onkeydown = (event) => {
  if (event.key === 'Enter') input.blur();
};
selectWeek(plan);

const install = document.querySelector<HTMLButtonElement>('#install')!;
let prompt: (Event & { prompt(): Promise<void> }) | undefined;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  prompt = event as typeof prompt;
});
install.onclick = () => {
  if (prompt) {
    void prompt.prompt();
    prompt = undefined;
  } else document.querySelector<HTMLDialogElement>('#installation')!.showModal();
};
window.addEventListener('appinstalled', () => {
  install.hidden = true;
});
if ('serviceWorker' in navigator)
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    error.textContent = 'Offline setup failed. Reopen online to try again.';
    error.hidden = false;
  });

function enableSound() {
  const player = playback!;
  void player.context
    .resume()
    .then(() => {
      if (player === playback) sync(true);
    })
    .catch(() => {
      if (player === playback) {
        blocked = true;
        render();
      }
    });
}

function sync(changed: boolean) {
  if (!pair || !playback) return;
  showSync();
  const status = pair.paired ? 'Paired' : pair.connected ? 'Waiting' : 'Linking';
  pairButton.querySelector('span')!.textContent = status;
  pairButton.setAttribute('aria-pressed', String(pair.paired));
  if (pair.paired && !together) {
    together = true;
    scanner.hidden = true;
    pairing.close();
    invite.hidden = true;
    invite.removeAttribute('href');
  }
  if (together) {
    instructions.textContent = pair.paired
      ? 'Your partner is at ' +
        pair.partnerBpm +
        ' BPM. You share the timer and set your own BPM.'
      : 'Waiting for the other phone. Audio continues while you reconnect.';
    leave.textContent = 'Unpair';
    keep.hidden = false;
  } else if (pair.connected && invite.hasAttribute('href')) {
    invite.hidden = false;
    instructions.textContent = 'On the other phone, tap Pair, then Scan a QR code.';
  } else {
    instructions.textContent = pair.connected
      ? 'Waiting for the other phone…'
      : 'Reconnecting…';
  }
  if (pair.connected) {
    started = pair.running || pair.position() > 0;
    const ready = playback.context.state === 'running';
    blocked = pair.running && !ready;
    if (ready) playback.sync(pair, voices, plan, changed);
  }
  render();
}

function unpair(reason?: string) {
  stopScan?.();
  stopScan = undefined;
  scanner.hidden = true;
  join.hidden = true;
  clearInterval(checkTimer);
  playback?.close();
  playback = undefined;
  const position = Math.max(0, pair?.position() ?? 0);
  pair?.close();
  pair = undefined;
  showSync();
  if (together || started) {
    started = position > 0;
    if (started) {
      loadTrack();
      audio.currentTime = position;
    }
  }
  together = false;
  blocked = false;
  pairing.close();
  keep.hidden = true;
  invite.hidden = true;
  invite.removeAttribute('href');
  pairButton.querySelector('span')!.textContent = 'Pair';
  pairButton.removeAttribute('aria-pressed');
  if (!started) selectWeek(plan);
  if (reason) {
    error.hidden = false;
    error.textContent = reason;
  }
  render();
}

function openPair(room: string, mode: 'host' | 'join') {
  const session = new Pair();
  if (audio.src) selectWeek(plan);
  pair = session;
  error.hidden = true;
  join.hidden = true;
  instructions.textContent = 'Connecting…';
  started = false;
  try {
    // Unlock the audio device from this user gesture on each phone.
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } })
      .audioSession;
    if (audioSession) audioSession.type = 'playback';
    playback = new Playback();
    playback.context.onstatechange = () => sync(true);
    enableSound();
    session.connect(room, plan.week, bpm, mode, sync, unpair);
    checkTimer = window.setInterval(() => {
      if (session.running && session.connected && playback?.context.state === 'running')
        playback.sync(session, voices, plan, false);
    }, 1000);
  } catch {
    unpair('Could not prepare audio. Try pairing again.');
  }
}
pairButton.onclick = () => {
  if (!pair) {
    const room = crypto.randomUUID();
    drawInvite(invite, room, plan.week);
    leave.textContent = 'Cancel';
    scanner.hidden = false;
    openPair(room, 'host');
  }
  pairing.showModal();
};
keep.onclick = () => pairing.close();
leave.onclick = () => unpair();
pairing.oncancel = () => {
  if (!together) unpair();
};
pairing.onclick = (event) => {
  if (event.target === pairing && together) pairing.close();
};

function offerJoin(match: RegExpExecArray) {
  const selected = weeks.find((w) => w.week === Number(match[2]))!;
  instructions.textContent =
    'Join week ' +
    selected.week +
    ' for ' +
    selected.length / 60 +
    ' minutes. Share the timer and keep your own BPM.';
  join.hidden = false;
  leave.textContent = 'Cancel';
  join.onclick = () => {
    selectWeek(selected);
    openPair(match[1]!, 'join');
  };
  if (!pairing.open) pairing.showModal();
}
scanner.onclick = () => {
  // Release this phone’s unused room before joining the other one.
  unpair();
  pairing.showModal();
  stopScan = scan(video, instructions, offerJoin);
};
const incoming = invitation(location.href);
if (incoming) {
  history.replaceState(null, '', location.pathname);
  offerJoin(incoming);
}
