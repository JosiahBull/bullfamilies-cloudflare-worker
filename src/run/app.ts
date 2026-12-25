import { interval, length, rounds, track } from './timer.js';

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

const arcs = document.querySelector('#arcs')!;
for (let i = 0; i < rounds; i++) {
  const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  arc.setAttribute('cx', '180');
  arc.setAttribute('cy', '180');
  arc.setAttribute('r', '173');
  arc.setAttribute('pathLength', '360');
  arc.setAttribute('stroke-dasharray', '39 321');
  arc.setAttribute('transform', `rotate(${3 + i * 45} 180 180)`);
  arcs.append(arc);
}
for (let i = 0; i < 60; i++) {
  const tick = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  tick.setAttribute('d', i % 5 === 0 ? 'M180 23v11' : 'M180 23v5');
  tick.setAttribute('transform', `rotate(${i * 6} 180 180)`);
  document.querySelector('#ticks')!.append(tick);
}

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function render() {
  const time = audio.currentTime;
  const state = interval(time);
  const finished = time >= length;
  const playing = !audio.paused;
  const phase = document.querySelector('#phase')!;
  if (phase.textContent !== state.phase) phase.textContent = state.phase;
  document.querySelector('#time')!.textContent = clock(state.remaining);
  document.querySelector('#next')!.textContent = finished
    ? state.next
    : 'Next · ' + state.next;
  document.querySelector('#round')!.textContent = `Round ${state.round} of ${rounds}`;
  document.querySelector('#total')!.textContent =
    clock(Math.max(0, Math.ceil(length - time))) + ' left';
  for (const [i, arc] of Array.from(arcs.children).entries()) {
    arc.classList.toggle('active', i < state.round);
  }
  start.querySelector('span')!.textContent = finished
    ? 'Start again'
    : playing
      ? 'Pause'
      : started
        ? 'Resume'
        : 'Start workout';
  document.querySelector('#symbol')!.setAttribute('d', playing && !finished ? pause : play);
  reset.hidden = !started || playing || finished;
}

async function begin() {
  error.hidden = true;
  try {
    if (loadedBpm !== bpm) {
      const position = audio.currentTime;
      const old = audio.src;
      audio.src = URL.createObjectURL(track(bpm, voices));
      if (old) URL.revokeObjectURL(old);
      loadedBpm = bpm;
      if (position > 0) audio.currentTime = position;
    }
    started = true;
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
  if (audio.currentTime >= length) audio.currentTime = 0;
  else if (!audio.paused) {
    audio.pause();
    return;
  }
  void begin();
};
reset.onclick = () => {
  audio.pause();
  audio.currentTime = 0;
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
  if (!audio.paused && audio.currentTime < length && bpm !== loadedBpm) void begin();
}
try {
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
render();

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
  } else document.querySelector('dialog')!.showModal();
};
window.addEventListener('appinstalled', () => {
  install.hidden = true;
});
if ('serviceWorker' in navigator)
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    error.textContent = 'Offline setup failed. Reopen online to try again.';
    error.hidden = false;
  });
