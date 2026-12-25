import { test, expect, type Page } from '@playwright/test';

// The local Worker rewrites the upstream host, including the WebSocket
// Origin. Each runner has a separate browser context and audio device.
const url = 'http://127.0.0.1:8796/';
// Observe the audio clock of the actual buffer being rendered, independently
// of the displayed countdown. Ignore future and already stopped segments.
async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const nodes = new Map<
      AudioBufferSourceNode,
      { at: number; offset: number; end: number }
    >();
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (at = 0, offset = 0) {
      nodes.set(this, { at, offset, end: at + this.buffer!.duration - offset });
      start.call(this, at, offset);
    };
    AudioBufferSourceNode.prototype.stop = function (at = 0) {
      nodes.get(this)!.end = at;
      stop.call(this, at);
    };
    Object.defineProperty(window, 'clickBpm', {
      get() {
        for (const [source, { at, end }] of nodes) {
          const now = source.context.currentTime;
          if (now < at || now >= end) continue;
          const buffer = source.buffer!;
          // Beat 12 is clear of the start cue, with distinct sample positions.
          return [179, 180].find((bpm) => {
            const index = Math.round((12 * 60 * buffer.sampleRate) / bpm);
            return Math.abs(buffer.getChannelData(0)[index + 12]!) > 0.03;
          });
        }
      },
    });
    Object.defineProperty(window, 'playingAt', {
      get() {
        for (const [source, { at, offset, end }] of nodes) {
          // currentTime is the render head. The OS may have different amounts
          // of audio queued on each virtual device. Compare output positions.
          const context = source.context as AudioContext;
          const stamp = context.getOutputTimestamp?.();
          const wall = performance.now();
          const now =
            stamp?.contextTime &&
            stamp.performanceTime &&
            Math.abs(wall - stamp.performanceTime) < 500
              ? stamp.contextTime + (wall - stamp.performanceTime) / 1000
              : context.currentTime -
                (context.outputLatency || 0) -
                (context.baseLatency || 0);
          if (now >= at && now < end) return now - at + offset;
        }
        return null;
      },
    });
  });
}
const time = (page: Page) =>
  page.evaluate(() => (window as Window & { playingAt?: number }).playingAt);
test.use({ viewport: { width: 320, height: 620 } });

test('independent BPMs show when beats match and keep the same workout clock', async ({
  page,
  browser,
}) => {
  const partner = await browser.newPage({ viewport: { width: 375, height: 700 } });
  try {
    for (const p of [page, partner]) p.on('pageerror', (e) => console.error(e.message));
    await Promise.all([observeAudio(page), observeAudio(partner)]);
    await page.goto(url);
    await page.locator('summary').click();
    await page.locator('button[value="6"]').click();
    await page.locator('#slower').click();
    await page.locator('#pair').click();
    await expect(page.locator('canvas')).toBeVisible();
    const link = await page.locator('#invite').getAttribute('href');
    expect(link).toMatch(/\/#pair=[0-9a-f-]{36}\.6$/);
    await partner.goto(link!);
    await partner.locator('#join').click();
    for (const p of [page, partner]) {
      await expect(p.locator('#pair')).toHaveText('Paired');
      await expect(p.locator('summary')).toHaveText('Week 6');
      await expect(p.locator('#time')).toHaveText('5:00');
      await expect(p.locator('#start')).toBeEnabled();
    }
    const checkCadence = async (a: number, b: number) => {
      await expect(page.locator('#bpm')).toHaveValue(String(a));
      await expect(partner.locator('#bpm')).toHaveValue(String(b));
      for (const p of [page, partner]) {
        const status = p.locator('#metronome-status');
        await expect(status).toBeVisible();
        await expect(status).toHaveText(a === b ? 'In sync' : 'Not in sync');
      }
    };
    await checkCadence(179, 180);
    await page.locator('#pair').click();
    await expect(page.locator('#instructions')).toContainText('180 BPM');
    await page.locator('#keep').click();
    await partner.locator('#slower').click();
    await checkCadence(179, 179);
    await partner.locator('#start').click();
    await expect(partner.locator('#start')).toHaveText('Pause');
    await expect(page.locator('#phase')).toHaveText('Get ready');
    const playingTogether = async (after: number) => {
      await expect
        .poll(
          async () => {
            const [a, b] = await Promise.all([time(page), time(partner)]);
            if (!a || !b || Math.min(a, b) < after) return Infinity;
            return Math.abs(a - b);
          },
          { timeout: 8500 },
        )
        .toBeLessThan(0.06);
    };
    await playingTogether(0.5);
    await page.locator('#faster').click();
    await checkCadence(180, 179);
    await playingTogether(1.5);
    // Check the PCM in the active sources as well as the displayed settings.
    await expect
      .poll(() =>
        Promise.all(
          [page, partner].map((p) =>
            p.evaluate(() => (window as Window & { clickBpm?: number }).clickBpm),
          ),
        ),
      )
      .toEqual([180, 179]);
    await partner.locator('#faster').click();
    await checkCadence(180, 180);
    await playingTogether(2);
    await page.locator('#start').click();
    for (const p of [page, partner]) {
      await expect(p.locator('#start')).toHaveText('Resume');
      await expect.poll(() => time(p)).toBeNull();
    }
    await expect(partner.locator('#time')).toHaveText(await page.locator('#time').innerText());
    await page.locator('#start').click();
    await playingTogether(2.5);
    await partner.locator('#start').click();
    await expect(page.locator('#reset')).toBeVisible();
    await page.locator('#reset').click();
    await expect(partner.locator('#start')).toHaveText('Start workout');
    await partner.locator('#pair').click();
    await partner.locator('#leave').click();
    await expect(page.locator('#pair')).toHaveText('Pair');
    await expect(partner.locator('#pair')).toHaveText('Pair');
    await expect(partner.locator('#bpm')).toHaveValue('180');
    await expect(page.locator('#bpm')).toHaveValue('180');
    for (const p of [page, partner]) await expect(p.locator('#metronome-status')).toBeHidden();
    await page.reload();
    await expect(page.locator('#bpm')).toHaveValue('180');
  } finally {
    await partner.close();
  }
});

test('reserved seats reject a third phone and reconnect to the latest pause', async ({
  page,
}) => {
  await page.goto(url);
  const result = await page.evaluate(async () => {
    const room = crypto.randomUUID();
    function open(device: string, mode: string) {
      const ws = new WebSocket(
        'ws://' + location.host + '/pair',
        'tempo.' + room + '.' + device + '.5.' + mode,
      );
      return ws;
    }
    function next(ws: WebSocket) {
      return new Promise<{
        at: number | null;
        elapsed: number;
        paired: boolean;
        partnerBpm: number | null;
        revision: number;
      }>((resolve) => (ws.onmessage = (event) => resolve(JSON.parse(event.data))));
    }
    const one = open(crypto.randomUUID(), 'host');
    await next(one);
    const key = crypto.randomUUID();
    const two = open(key, 'join.170');
    await next(two);
    const third = open(crypto.randomUUID(), 'join');
    const rejected = await new Promise<number>(
      (resolve) => (third.onclose = (event) => resolve(event.code)),
    );
    one.send('play:0');
    const first = await next(one);
    two.send('play:0');
    const duplicate = await next(one);
    two.close();
    const disconnected = await next(one);
    one.send('pause:1');
    const paused = await next(one);
    const back = open(key, 'resume.170');
    const resumed = await next(back);
    back.send('leave');
    return { first, duplicate, rejected, disconnected, paused, resumed };
  });
  expect(result.rejected).toBe(4001);
  expect(result.first.at).toBeGreaterThan(0);
  expect(result.duplicate).toEqual(result.first);
  expect(result.first.partnerBpm).toBe(170);
  expect(result.disconnected.paired).toBe(false);
  expect(result.disconnected.partnerBpm).toBeNull();
  expect(result.paused.at).toBeNull();
  expect(result.resumed).toEqual({
    ...result.paused,
    paired: true,
    bpm: 170,
    partnerBpm: 180,
  });
});

test('scan the other screen in-app and release the camera before joining', async ({
  page,
  browser,
}) => {
  const partner = await browser.newPage();
  try {
    await page.goto(url);
    await page.locator('#pair').click();
    await expect(page.locator('canvas')).toBeVisible();
    const code = await page
      .locator('canvas')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await partner.goto(url);
    await partner.evaluate((image) => {
      Object.getPrototypeOf(navigator.mediaDevices).getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 600;
        const ctx = canvas.getContext('2d')!;
        const bytes = Uint8Array.from(atob(image.split(',')[1]!), (c) => c.charCodeAt(0));
        const qr = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const stream = canvas.captureStream(10);
        const draw = setInterval(() => {
          ctx.drawImage(qr, 0, 0, 600, 600);
          if (!stream.active) {
            clearInterval(draw);
            document.title = 'Released';
          }
        }, 50);
        return stream;
      };
    }, code);
    await partner.locator('#pair').click();
    await partner.getByRole('button', { name: 'Scan a QR code' }).click();
    await partner.locator('#join:visible, #preview:visible').waitFor({ timeout: 5000 });
    if (await partner.locator('#preview').isVisible()) await partner.click('#preview');
    await expect(partner.locator('#join')).toBeVisible();
    await expect(partner).toHaveTitle('Released');
    await partner.locator('#join').click();
    await expect(page.locator('#pair')).toHaveText('Paired');
    await expect(partner.locator('#pair')).toHaveText('Paired');
  } finally {
    await partner.close();
  }
});

test('camera denial leaves solo controls usable and ignores foreign invites', async ({
  page,
}) => {
  await page.goto(url);
  const accepted = await page.evaluate(async () => {
    const { invitation } = await import('/scan.js' as string);
    const hash = '#pair=' + crypto.randomUUID() + '.7';
    Object.getPrototypeOf(navigator.mediaDevices).getUserMedia = async () => {
      throw new DOMException('Denied', 'NotAllowedError');
    };
    return ['https://example.com/', location.origin + '/other/', location.origin + '/'].map(
      (prefix) => !!invitation(prefix + hash),
    );
  });
  expect(accepted).toEqual([false, false, true]);
  await page.locator('#pair').click();
  await page.locator('#scan').click();
  await expect(page.locator('#instructions')).toContainText('Camera unavailable');
  await page.locator('#leave').click();
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#bpm')).toBeEnabled();
});
