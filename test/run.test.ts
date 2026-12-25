import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import worker from '../dist/worker.js';
import { interval, track } from '../dist/run/timer.js';

const host = 'https://run.bullfamilies.com';
test('only the timer host serves the installable app', async () => {
  const page = worker.fetch(new Request(host + '/?ignored'));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Start workout/);
  const manifest = await worker.fetch(new Request(host + '/app.webmanifest')).json();
  assert.equal(manifest.display, 'standalone');
  for (const path of [
    '/',
    '/app.js',
    '/timer.js',
    '/style.css',
    '/sw.js',
    '/apple.png',
    ...manifest.icons.map((icon: { src: string }) => icon.src),
  ]) {
    const response = worker.fetch(new Request(host + path));
    assert.equal(response.status, 200);
    assert((await response.arrayBuffer()).byteLength > 0);
    assert.equal(
      worker.fetch(new Request('https://run.direct.bullfamilies.com' + path)).status,
      403,
    );
  }
  assert.equal(worker.fetch(new Request(host + '/missing')).status, 404);
  assert.equal(worker.fetch(new Request(host, { method: 'POST' })).status, 405);
  assert.equal(await worker.fetch(new Request(host, { method: 'HEAD' })).text(), '');
});
test('eight full rounds finish after the last walk', () => {
  for (let n = 0; n < 8; n++) {
    const start = n * 150;
    assert.equal(interval(start).round, n + 1);
    assert.equal(interval(start).phase, 'Run');
    assert.equal(interval(start).remaining, 120);
    assert.equal(interval(start + 119.99).remaining, 1);
    assert.equal(interval(start + 120).phase, 'Walk');
    assert.equal(interval(start + 120).remaining, 30);
    assert.equal(interval(start + 149.99).remaining, 1);
  }
  assert.equal(interval(1199).next, 'Finish');
  assert.equal(interval(1200).phase, 'Complete');
  assert.equal(interval(1201).remaining, 0);
});
function voice(name: string) {
  return new Int16Array(
    Uint8Array.from(readFileSync('src/run/' + name + '.wav').subarray(44)).buffer,
  );
}
test('the media contains every beat, silent walks and all transition cues', async () => {
  const start = voice('run'),
    walk = voice('walk'),
    done = voice('done');
  const rate = 16000;
  for (const bpm of [180, 173]) {
    const audio = await track(bpm, [start, walk, done]).arrayBuffer();
    const header = new DataView(audio);
    assert.equal(header.getUint32(24, true), rate);
    assert.equal(header.getUint32(40, true), audio.byteLength - 44);
    const data = new Int16Array(audio, 44);
    for (let n = 0; n < 8; n++) {
      const offset = n * rate * 150;
      const section = data.subarray(offset, offset + rate * 120);
      const rest = data.subarray(offset + rate * 120, offset + rate * 150);
      assert.deepEqual(rest.subarray(0, walk.length), walk);
      assert(!rest.subarray(walk.length).some(Boolean));
      for (let beat = 0; beat < 2 * bpm; beat++) {
        const at = Math.round((beat * rate * 60) / bpm);
        assert(Math.abs(section[at + 12]! - (start[at + 12] ?? 0)) > 1000);
        assert(
          !section
            .subarray(
              Math.max(at + 720, start.length),
              Math.round(((beat + 1) * rate * 60) / bpm),
            )
            .some(Boolean),
        );
      }
    }
    assert.deepEqual(data.subarray(rate * 1200), done);
  }
});
