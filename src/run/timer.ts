function workout(week: number, minutes: number, rounds: number) {
  const run = minutes * 60;
  const walk = rounds === 1 ? 0 : 30;
  const lap = run + walk;
  return { week, run, walk, lap, rounds, length: lap * rounds };
}

export const weeks = [
  workout(5, 2, 8),
  workout(6, 5, 4),
  workout(7, 10, 2),
  workout(8, 20, 1),
] as const;
export type Workout = (typeof weeks)[number];
export const rate = 16000;

export function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function interval(time: number, { lap, run, rounds, length, walk }: Workout) {
  const round = Math.min(rounds, Math.floor(time / lap) + 1);
  const seconds = time % lap;
  const finished = time >= length;
  const running = seconds < run;
  return {
    round,
    phase: finished ? 'Complete' : running ? 'Run' : 'Walk',
    remaining: finished ? 0 : Math.ceil((running ? run : lap) - seconds),
    next: finished
      ? clock(length) + ' total'
      : running && walk
        ? 'Walk ' + clock(walk)
        : round === rounds
          ? 'Finish'
          : 'Run ' + clock(run),
  };
}

export type Voices = [Int16Array, Int16Array, Int16Array];

export function parts(bpm: number, [start, walk, done]: Voices, plan: Workout) {
  // Every run is a whole number of minutes at an integer cadence.
  // Reuse one minute of clicks even for the 20-minute continuous run.
  const samples = new Int16Array(60 * rate);
  const click = Int16Array.from({ length: rate * 0.045 }, (_, i) => {
    const t = i / rate;
    const tone = Math.sin(2 * Math.PI * 1050 * t) + 0.45 * Math.sin(2 * Math.PI * 1660 * t);
    return 10500 * tone * Math.min(1, t * 900) * Math.exp(-125 * t);
  });
  for (let beat = 0; beat < bpm; beat++) {
    const offset = Math.round((beat * rate * 60) / bpm);
    samples.set(click, offset);
  }
  const minute = samples.slice();
  for (let i = 0; i < start.length; i++) samples[i] = start[i]! + samples[i]! * 0.45;
  const rest = new Int16Array(plan.walk * rate);
  if (plan.walk) rest.set(walk);
  const section = [samples, ...Array<Int16Array>(plan.run / 60 - 1).fill(minute), rest].filter(
    (p) => p.length,
  );
  return [...Array<Int16Array[]>(plan.rounds).fill(section).flat(), done];
}

// Solo playback uses a single seekable track, even with JavaScript suspended.
export function track(bpm: number, voices: Voices, plan: Workout) {
  const blobs = new Map<Int16Array, Blob>();
  const chunks = parts(bpm, voices, plan).map((samples) => {
    if (!blobs.has(samples))
      blobs.set(samples, new Blob([samples as Int16Array<ArrayBuffer>]));
    return blobs.get(samples)!;
  });
  // RIFF PCM, 16-bit mono.
  const dataBytes = chunks.reduce((total, chunk) => total + chunk.size, 0);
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
  return new Blob([header, ...chunks], {
    type: 'audio/wav',
  });
}
