import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import worker from '../dist/worker.js';
import { interval, track, weeks } from '../dist/run/timer.js';

const host = 'https://run.bullfamilies.com';
test('only the timer host serves the installable app', async () => {
  const page = worker.fetch(new Request(host + '/?ignored'));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Start workout/);
  const manifest = await worker.fetch(new Request(host + '/app.webmanifest')).json();
  assert.equal(manifest.display, 'standalone');
  // Keep the bare ID for iOS Now Playing (WebKit bug 267810, comments 3–4).
  assert.equal(manifest.id, 'tempo-run-timer');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  for (const path of [
    '/',
    '/app.js',
    '/timer.js',
    '/playback.js',
    '/scan.js',
    '/decode.js',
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
test('every week matches the program through its last second', () => {
  assert.deepEqual(
    weeks.map((w) => [w.week, w.run, w.walk, w.rounds, w.length]),
    [
      [5, 120, 30, 8, 1200],
      [6, 300, 30, 4, 1320],
      [7, 600, 30, 2, 1260],
      [8, 1200, 0, 1, 1200],
    ],
  );
  for (const plan of weeks) {
    for (let n = 0; n < plan.rounds; n++) {
      const start = n * plan.lap;
      assert.equal(interval(start, plan).round, n + 1);
      assert.equal(interval(start, plan).phase, 'Run');
      assert.equal(interval(start, plan).remaining, plan.run);
      assert.equal(interval(start + plan.run - 0.01, plan).remaining, 1);
      if (plan.walk) {
        assert.equal(interval(start + plan.run, plan).phase, 'Walk');
        assert.equal(interval(start + plan.run, plan).remaining, 30);
        assert.equal(interval(start + plan.lap - 0.01, plan).remaining, 1);
      }
    }
    assert.equal(interval(plan.length - 1, plan).next, 'Finish');
    assert.equal(interval(plan.length, plan).phase, 'Complete');
    assert.equal(interval(plan.length + 1, plan).remaining, 0);
  }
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
  for (const plan of weeks)
    for (const bpm of [180, 173]) {
      const audio = await track(bpm, [start, walk, done], plan).arrayBuffer();
      const header = new DataView(audio);
      assert.equal(header.getUint32(24, true), rate);
      assert.equal(header.getUint32(40, true), audio.byteLength - 44);
      const data = new Int16Array(audio, 44);
      for (let n = 0; n < plan.rounds; n++) {
        const offset = n * rate * plan.lap;
        const section = data.subarray(offset, offset + rate * plan.run);
        const rest = data.subarray(offset + rate * plan.run, offset + rate * plan.lap);
        if (plan.walk) assert.deepEqual(rest.subarray(0, walk.length), walk);
        assert(!rest.subarray(walk.length).some(Boolean));
        for (let beat = 0; beat < (plan.run / 60) * bpm; beat++) {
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
      assert.deepEqual(data.subarray(rate * plan.length), done);
    }
});

test('pairing requires an explicit WebSocket upgrade from the timer origin', async () => {
  const token = 'tempo.' + crypto.randomUUID() + '.' + crypto.randomUUID() + '.5.host';
  for (const headers of [
    { Origin: host, Upgrade: 'websocket', 'Sec-WebSocket-Protocol': 'bad' },
    {
      Origin: 'https://other.bullfamilies.com',
      Upgrade: 'websocket',
      'Sec-WebSocket-Protocol': token,
    },
    { Origin: host, Upgrade: 'http', 'Sec-WebSocket-Protocol': token },
  ]) {
    // Any attempt to reach the namespace would throw here.
    const response = await worker.fetch(
      new Request(host + '/pair', { headers }),
      {},
      {
        exports: { RunRoom: null! },
      },
    );
    assert.equal(response.status, 403);
  }
});
