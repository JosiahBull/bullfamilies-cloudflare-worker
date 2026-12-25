import { test, expect, type Page } from '@playwright/test';

// The local Worker rewrites the upstream host, including the WebSocket
// Origin. Each runner has a separate browser context and audio element.
const url = 'http://127.0.0.1:8796/';
const time = (page: Page) => page.evaluate(() => document.querySelector('audio')!.currentTime);
test.use({ viewport: { width: 320, height: 620 } });

test('two runners share a week, start, pause, resume and reset with independent BPM', async ({
  page,
  browser,
}) => {
  const partner = await browser.newPage({ viewport: { width: 375, height: 700 } });
  try {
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
    await expect(page.locator('#bpm')).toHaveValue('179');
    await expect(partner.locator('#bpm')).toHaveValue('180');
    await partner.locator('#start').click();
    await expect(page.locator('#phase')).toHaveText('Get ready');
    // Check the playing clocks before pausing snaps both to the shared position.
    const playingTogether = async (after: number, minimumMs: number) => {
      const since = performance.now();
      await expect
        .poll(
          async () => {
            const [a, b] = await Promise.all([time(page), time(partner)]);
            // A headless audio sink may buffer faster than wall time. Check
            // that the server countdown has also elapsed before pausing.
            const elapsed = performance.now() - since;
            if (elapsed < minimumMs || Math.min(a, b) <= after) return Infinity;
            return Math.abs(a - b);
          },
          { timeout: 8000 },
        )
        .toBeLessThan(0.4);
    };
    await playingTogether(3.5, 3500);
    await page.locator('#start').click();
    for (const p of [page, partner]) {
      await expect(p.locator('#start')).toHaveText('Resume');
      await expect(p.locator('audio')).toHaveJSProperty('paused', true);
    }
    const position = await time(partner);
    expect(await time(page)).toBeCloseTo(position, 1);
    await page.locator('#start').click();
    await playingTogether(position + 1.25, 2250);
    await partner.locator('#start').click();
    await expect(page.locator('#reset')).toBeVisible();
    await page.locator('#reset').click();
    await expect(partner.locator('#start')).toHaveText('Start workout');
    await partner.locator('#pair').click();
    await partner.locator('#leave').click();
    await expect(page.locator('#pair')).toHaveText('Pair');
    await expect(partner.locator('#pair')).toHaveText('Pair');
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
        revision: number;
      }>((resolve) => (ws.onmessage = (event) => resolve(JSON.parse(event.data))));
    }
    const one = open(crypto.randomUUID(), 'host');
    await next(one);
    const key = crypto.randomUUID();
    const two = open(key, 'join');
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
    const back = open(key, 'resume');
    const resumed = await next(back);
    back.send('leave');
    return { first, duplicate, rejected, disconnected, paused, resumed };
  });
  expect(result.rejected).toBe(4001);
  expect(result.first.at).toBeGreaterThan(0);
  expect(result.duplicate).toEqual(result.first);
  expect(result.disconnected.paired).toBe(false);
  expect(result.paused.at).toBeNull();
  expect(result.resumed).toEqual({ ...result.paused, paired: true });
});
