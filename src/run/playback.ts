import { parts, rate, type Voices, type Workout } from './timer.js';
import type { Pair } from './pair.js';

// Map performance-clock seconds to the sample that will be heard at that
// instant. Prefer a hardware timestamp over adding estimated latencies.
export function audioOffset(context: AudioContext) {
  const stamp = context.getOutputTimestamp?.();
  const now = performance.now() / 1000;
  if (
    stamp?.contextTime &&
    stamp.performanceTime &&
    Math.abs(now - stamp.performanceTime / 1000) < 0.5
  )
    return stamp.contextTime - stamp.performanceTime / 1000;
  return context.currentTime - now - (context.baseLatency || 0) - (context.outputLatency || 0);
}

export class Playback {
  readonly context = new AudioContext({ latencyHint: 'interactive' });
  private sources = new Map<AudioBufferSourceNode, number>();
  private buffers: AudioBuffer[] = [];
  private cadence = 0;
  private origin?: number;
  private previousDrift = 0;

  private prepare(bpm: number, voices: Voices, plan: Workout) {
    const cache = new Map<Int16Array, AudioBuffer>();
    this.buffers = parts(bpm, voices, plan).map((samples) => {
      let buffer = cache.get(samples);
      if (!buffer) {
        buffer = this.context.createBuffer(1, samples.length, rate);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
        cache.set(samples, buffer);
      }
      return buffer;
    });
    this.cadence = bpm;
  }

  private stop(at: number) {
    for (const [source, end] of this.sources) {
      if (at >= end) continue;
      source.stop(at);
      this.sources.set(source, at);
    }
  }

  // Schedule every segment up front. No timer callbacks on individual beats.
  sync(pair: Pair, voices: Voices, plan: Workout, changed: boolean) {
    const timing = pair.timing;
    if (!timing || !pair.bpm) return;
    const { start, elapsed, change } = timing;
    if (start === null) {
      if (this.origin !== undefined)
        this.stop(Math.max(0, change + audioOffset(this.context)));
      this.origin = undefined;
      return;
    }

    if (this.cadence !== pair.bpm) this.prepare(pair.bpm, voices, plan);
    const offset = audioOffset(this.context);
    const origin = start - elapsed + offset;
    if (!changed && this.origin !== undefined) {
      // Ignore timestamp jitter. Correct sustained drift after a route change,
      // an interruption or gradual divergence of the two hardware clocks.
      const drift = origin - this.origin;
      const previous = this.previousDrift;
      this.previousDrift = drift;
      if (Math.abs(drift) < 0.012 || Math.abs(previous) < 0.012 || drift * previous < 0)
        return;
    }
    this.previousDrift = 0;
    this.origin = origin;
    const cut = Math.max(this.context.currentTime + 0.035, change + offset);
    this.stop(cut);
    let when = origin;
    for (const buffer of this.buffers) {
      const end = when + buffer.duration;
      const from = Math.max(cut, when, start + offset);
      if (from < end) {
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.connect(this.context.destination);
        source.onended = () => this.sources.delete(source);
        source.start(from, from - when);
        this.sources.set(source, end);
      }
      when = end;
    }
  }

  close() {
    this.context.onstatechange = null;
    this.stop(0);
    void this.context.close();
  }
}
