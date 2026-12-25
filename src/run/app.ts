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
let lead = 0;
let pair: Pair | undefined;
let resumeTimer: number | undefined;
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
  lead = 0;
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
  const time = Math.max(0, audio.currentTime - lead);
  const state = interval(time, plan);
  const finished = time >= plan.length;
  const playing = pair ? pair.running : !audio.paused;
  const counting = playing && audio.currentTime < lead;
  pairButton.disabled = !pair && started && !finished;
  start.disabled = !!pair && (!pair.connected || ((!playing || finished) && !pair.paired));
  reset.disabled = !!pair && !pair.connected;
  const phase = document.querySelector('#phase')!;
  const label = counting ? 'Get ready' : state.phase;
  if (phase.textContent !== label) phase.textContent = label;
  const countdown = document.querySelector('#time')!;
  countdown.textContent = counting
    ? String(Math.ceil(lead - audio.currentTime))
    : clock(state.remaining);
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
  audio.src = URL.createObjectURL(track(bpm, voices, plan, lead));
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
    blocked = !!pair;
    error.textContent = 'Audio could not start. Tap to try again.';
    error.hidden = false;
  }
  render();
}

start.onclick = () => {
  if (pair) {
    if (blocked) {
      sync(true);
      return;
    }
    pair.send(pair.running && audio.currentTime - lead < plan.length ? 'pause' : 'play');
    return;
  }
  if (audio.currentTime - lead >= plan.length) audio.currentTime = lead;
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
  audio.currentTime = lead;
  started = false;
  render();
};
for (const event of ['play', 'pause', 'ended', 'timeupdate', 'seeked'])
  audio.addEventListener(event, render);
document.addEventListener('visibilitychange', render);

function adjust(value: number) {
  bpm = Number.isFinite(value) ? Math.min(240, Math.max(60, Math.round(value))) : bpm;
  input.value = String(bpm);
  slower.disabled = bpm === 60;
  faster.disabled = bpm === 240;
  try {
    localStorage.setItem('bpm', input.value);
  } catch {
    /* Private storage may be disabled. */
  }
  if (!audio.paused && started && audio.currentTime - lead < plan.length && bpm !== loadedBpm)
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

// Compensate once for each phone's media pipeline during the silent lead-in.
let latency = 0;
let calibration: number | undefined;
function calibrate() {
  if (!pair?.connected || !pair.running || audio.paused || audio.currentTime >= lead) return;
  const target = lead + pair.position();
  latency = Math.min(0.9, Math.max(0, target - audio.currentTime));
  // A seek has its own startup delay. Account for it without seeking
  // repeatedly, which can actually push a slower decoder further behind.
  if (latency > 0.1 && target + latency < lead) audio.currentTime = target + latency;
}

// Audio output can restart after a Bluetooth handoff or a background
// interruption. Recheck against the room clock after the decoder settles.
let lastCheck = 0;
audio.addEventListener('timeupdate', () => {
  if (
    pair?.connected &&
    pair.running &&
    !audio.paused &&
    pair.position() > 1.5 &&
    performance.now() - lastCheck > 2500
  ) {
    sync(false);
    lastCheck = performance.now();
  }
});

function sync(changed: boolean) {
  if (!pair) return;
  const status = pair.paired ? 'Paired' : pair.connected ? 'Waiting' : 'Linking';
  pairButton.querySelector('span')!.textContent = status;
  pairButton.setAttribute('aria-pressed', String(pair.paired));
  if (pair.paired && !together) {
    together = true;
    pairing.close();
    invite.hidden = true;
    invite.removeAttribute('href');
  }
  if (together) {
    instructions.textContent = pair.paired
      ? 'Either phone can start or pause this workout. Unpair to continue separately.'
      : 'Waiting for the other phone. Audio continues while you reconnect.';
    leave.textContent = 'Unpair';
    keep.hidden = false;
  } else if (pair.connected && invite.hasAttribute('href')) {
    invite.hidden = false;
    instructions.textContent = 'Scan with the other phone’s camera, then tap Join workout.';
  } else {
    instructions.textContent = pair.connected
      ? 'Waiting for the other phone…'
      : 'Reconnecting…';
  }
  // Refine the media position on reconnect and correct significant drift.
  if (pair.connected) {
    const position = pair.position();
    const target = Math.max(0, lead + position);
    const drift = target - audio.currentTime;
    // A running seek can take longer than starting a paused track. Learn
    // the difference from the residual offset instead of chasing the same
    // delay every few seconds. Leave room for the opening voice cue.
    const correcting =
      pair.running &&
      !audio.paused &&
      position > 1.5 &&
      position < plan.length &&
      performance.now() - lastCheck >= 2500 &&
      Math.abs(drift) > 0.25;
    if (changed || correcting) {
      if (correcting && !changed) latency = Math.max(0, Math.min(0.9, latency + drift));
      lastCheck = performance.now();
      clearTimeout(resumeTimer);
      clearTimeout(calibration);
      blocked = false;
      if (!pair.running) {
        audio.pause();
        audio.currentTime = target;
        started = position > 0;
      } else {
        // Start the decoder early on resume without cutting into a spoken cue.
        const delay = pair.resumeDelay() - latency * 1000;
        if (delay > 0) resumeTimer = window.setTimeout(() => sync(true), Math.ceil(delay));
        else if (position >= plan.length + voices[2].length / 16000) {
          audio.pause();
          audio.currentTime = lead + plan.length;
        } else {
          if (position < 0 && audio.paused) calibration = window.setTimeout(calibrate, 1550);
          audio.currentTime = target + (position > 0 && !audio.paused ? latency : 0);
          if (audio.paused) void begin();
        }
      }
    }
  }
  render();
}

function unpair(reason?: string) {
  clearTimeout(resumeTimer);
  clearTimeout(calibration);
  pair?.close();
  pair = undefined;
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
  pair = session;
  error.hidden = true;
  join.hidden = true;
  instructions.textContent = 'Connecting…';
  latency = 0;
  lead = 3;
  started = false;
  try {
    // Request playback from this tap, but don't block the QR on the decoder.
    // The first room snapshot also pauses this silent pre-roll. If playback
    // needs another gesture, begin() offers Enable audio at the shared time.
    loadTrack();
    void audio
      .play()
      .then(() => {
        if (session === pair && !session.running) audio.pause();
      })
      .catch(() => {
        /* A fast snapshot can abort the pre-roll. */
      });
    session.connect(room, plan.week, mode, sync, unpair);
  } catch {
    if (session === pair) unpair('Could not prepare audio. Try pairing again.');
  }
}
pairButton.onclick = () => {
  if (!pair) {
    const room = crypto.randomUUID();
    drawInvite(invite, room, plan.week);
    leave.textContent = 'Cancel';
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

const invitation = /^#pair=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.([5-8])$/.exec(
  location.hash,
);
if (invitation) {
  history.replaceState(null, '', location.pathname);
  const selected = weeks.find((w) => w.week === Number(invitation[2]))!;
  instructions.textContent =
    'Join week ' +
    selected.week +
    ' for ' +
    selected.length / 60 +
    ' minutes. Each phone keeps its own cadence.';
  join.hidden = false;
  join.onclick = () => {
    selectWeek(selected);
    openPair(invitation[1]!, 'join');
  };
  pairing.showModal();
}
