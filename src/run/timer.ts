export const rounds = 8;
export const run = 120;
export const lap = run + 30;
export const length = lap * rounds;
const rate = 16000;

export function interval(time: number) {
  const round = Math.min(rounds, Math.floor(time / lap) + 1);
  const seconds = time % lap;
  const finished = time >= length;
  const running = seconds < run;
  return {
    round,
    phase: finished ? 'Complete' : running ? 'Run' : 'Walk',
    remaining: finished ? 0 : Math.ceil((running ? run : lap) - seconds),
    next: finished
      ? '20:00 total'
      : running
        ? 'Walk 0:30'
        : round === rounds
          ? 'Finish'
          : 'Run 2:00',
  };
}

// A single seekable media track keeps the clock, spoken cues and metronome
// together even if the browser suspends JS while the screen is locked.
export function track(bpm: number, [start, walk, done]: [Int16Array, Int16Array, Int16Array]) {
  const samples = new Int16Array(lap * rate);
  samples.set(start);
  samples.set(walk, run * rate);
  const click = Int16Array.from({ length: rate * 0.045 }, (_, i) => {
    const t = i / rate;
    const tone = Math.sin(2 * Math.PI * 1050 * t) + 0.45 * Math.sin(2 * Math.PI * 1660 * t);
    return 10500 * tone * Math.min(1, t * 900) * Math.exp(-125 * t);
  });
  for (let beat = 0; beat < bpm * 2; beat++) {
    const offset = Math.round((beat * rate * 60) / bpm);
    for (let i = 0; i < click.length; i++) {
      const at = offset + i;
      samples[at] = samples[at]! + click[i]! * (at < start.length ? 0.45 : 1);
    }
  }
  // RIFF PCM, 16-bit mono. Reuse one immutable round eight times.
  const dataBytes = samples.byteLength * rounds + done.byteLength;
  const header = new DataView(new ArrayBuffer(44));
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, dataBytes + 36, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, dataBytes, true);
  const section = new Blob([samples]);
  return new Blob([header, ...Array(rounds).fill(section), done], { type: 'audio/wav' });
}
