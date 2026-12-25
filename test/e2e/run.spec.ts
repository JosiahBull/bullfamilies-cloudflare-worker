import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import worker from '../../dist/worker.js';

// Loopback is a secure context. Use a real origin so the service worker
// can install and serve a cold offline reload without Playwright routing.
const server = createServer(async (req, res) => {
  const response = worker.fetch(new Request('https://run.bullfamilies.com' + req.url));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
let url: string;
test.beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing local test server');
  url = 'http://127.0.0.1:' + address.port;
});
test.afterAll(() => server.close());
test.use({ serviceWorkers: 'allow', viewport: { width: 320, height: 640 } });

test('start, change cadence, walk, pause, resume and finish', async ({ page }) => {
  await page.goto(url);
  const audio = page.locator('audio');
  await audio.evaluate((element: HTMLAudioElement) => {
    element.addEventListener('error', () => console.error(element.error?.message));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text());
  });
  const bpm = page.locator('#bpm');
  const phase = page.locator('#phase');
  const start = page.locator('#start');
  await expect(bpm).toHaveValue('180');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    320,
  );
  await start.click();
  await expect(start).toHaveText('Pause');
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration))
    .toBeCloseTo(1201.37, 1);
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime))
    .toBeGreaterThan(0);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = 121;
  });
  await expect(phase).toHaveText('Walk');
  await page.locator('#faster').click();
  await expect(bpm).toHaveValue('181');
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime))
    .toBeGreaterThan(121);
  await start.click();
  await expect(start).toHaveText('Resume');
  await expect(audio).toHaveJSProperty('paused', true);
  await start.click();
  await expect(start).toHaveText('Pause');
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = 150;
  });
  await expect(page.locator('#round')).toHaveText('Round 2 of 8');
  await expect(phase).toHaveText('Run');
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = 1199.6;
  });
  await expect(phase).toHaveText('Complete');
  await expect(start).toHaveText('Start again');
  await start.click();
  await expect(start).toHaveText('Pause');
  await start.click();
  await page.locator('#reset').click();
  await expect(start).toHaveText('Start workout');
  await page.reload();
  await expect(bpm).toHaveValue('181');
});

test('installed assets include the offline audio and controls', async ({ page, context }) => {
  await page.goto(url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.locator('#start').click();
  await expect
    .poll(() => page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime))
    .toBeGreaterThan(0);
});

test('the week picker updates the workout and remembers it offline', async ({
  page,
  context,
}) => {
  await page.goto(url);
  const picker = page.locator('summary');
  const start = page.locator('#start');
  const audio = page.locator('audio');
  const reset = page.locator('#reset');
  await expect(picker).toHaveText('Week 5');
  await picker.click();
  await expect(page.locator('#weeks button')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(page.locator('#weeks')).toBeHidden();
  await picker.click();
  await page.locator('button[value="6"]').click();
  await expect(page.locator('#time')).toHaveText('5:00');
  await expect(page.locator('#total')).toHaveText('22:00 left');
  await expect(page.locator('#arcs circle')).toHaveCount(4);
  await start.click();
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration))
    .toBeCloseTo(1321.37, 1);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = 301;
  });
  await expect(page.locator('#phase')).toHaveText('Walk');
  await expect(page.locator('#next')).toHaveText('Next · Run 5:00');
  await start.click();
  await expect(reset).toBeVisible();
  expect(Math.round((await reset.boundingBox())!.width)).toBeGreaterThanOrEqual(76);
  await picker.click();
  await expect(page.locator('button[value="7"]')).toBeDisabled();
  await reset.click();
  await picker.click();
  await page.locator('button[value="7"]').click();
  await expect(page.locator('#time')).toHaveText('10:00');
  await expect(page.locator('#total')).toHaveText('21:00 left');
  await expect(page.locator('#arcs circle')).toHaveCount(2);
  await start.click();
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration))
    .toBeCloseTo(1261.37, 1);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = 1260;
  });
  await expect(page.locator('#phase')).toHaveText('Complete');
  await picker.click();
  await page.locator('button[value="8"]').click();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await expect(picker).toHaveText('Week 8');
  await expect(page.locator('#time')).toHaveText('20:00');
  await expect(page.locator('#arcs circle')).toHaveCount(1);
  await expect(page.locator('#effort')).toHaveText('≤5/10 effort');
  await start.click();
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration))
    .toBeCloseTo(1201.37, 1);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = 1180;
  });
  await expect(page.locator('#total')).toHaveText(/0:\d\d left/);
  await expect(page.locator('#phase')).toHaveText('Run');
});
