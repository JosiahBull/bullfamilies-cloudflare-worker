import { AxeBuilder } from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';

const local = 'http://127.0.0.1:8793/';
const bookmark = 'https://example-app.bullfamilies.com';
const direct = 'https://example-app.direct.bullfamilies.com/';
const probe = direct + '.well-known/bullfamilies-connected-v2';

// Keep the original bookmark on the public response for the entire test.
// Intercept every request before navigation. No public or private DNS is needed.
async function network(page: Page) {
  const publicPage = await page.request.get(local);
  const state = {
    mode: 'offline' as 'offline' | 'wrong-origin' | 'connected',
    probes: 0,
    visits: 0,
    unexpected: [] as string[],
  };

  await page.context().route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();

    if (new URL(url).origin === bookmark && request.isNavigationRequest()) {
      return route.fulfill({ response: publicPage });
    }

    if (url === probe) {
      state.probes++;
      if (state.mode === 'offline') return route.abort('failed');

      return route.fulfill({
        headers: {
          'Access-Control-Allow-Origin':
            state.mode === 'connected' ? bookmark : 'https://wrong.invalid',
          'Content-Type': 'text/plain',
        },
        body: 'bullfamilies-private-proxy-v2',
      });
    }

    if (url === direct && request.isNavigationRequest() && state.mode === 'connected') {
      state.visits++;
      return route.fulfill({ contentType: 'text/html', body: '<h1>Private app</h1>' });
    }

    state.unexpected.push(url);
    return route.abort();
  });

  return state;
}

test('a cached public page reconnects only after the exact host passes CORS', async ({
  page,
}) => {
  const state = await network(page);
  const url = bookmark + '/reset?token=sentinel#private';
  const button = page.getByRole('button', { name: 'Connect now' });
  const status = page.getByRole('status');

  await page.goto(url);
  await expect.poll(() => state.probes).toBeGreaterThan(0);
  await button.click();
  await expect(status).toContainText('try again');
  await expect(page).toHaveURL(url);

  // A correct marker with the wrong CORS origin must still fail.
  state.mode = 'wrong-origin';
  const previous = state.probes;
  await button.click();
  await expect.poll(() => state.probes).toBeGreaterThan(previous);
  await expect(status).toContainText('try again');
  await expect(page).toHaveURL(url);

  state.mode = 'connected';
  await button.click();
  await expect(page).toHaveURL(direct);
  await expect(page.getByRole('heading')).toHaveText('Private app');
  expect(state.visits).toBe(1);
  expect(state.unexpected).toEqual([]);
});

test('the served CSP blocks other destinations before a request leaves the browser', async ({
  page,
}) => {
  const state = await network(page);
  await page.goto(bookmark);
  const directive = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener(
          'securitypolicyviolation',
          (event) => resolve(event.effectiveDirective),
          { once: true },
        );
        void fetch('https://outside.invalid/blocked').catch(() => {});
      }),
  );

  expect(directive).toBe('connect-src');
  expect(state.unexpected).toEqual([]);
});

test('the narrow layout supports keyboard navigation and accessible controls', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await network(page);
  await page.goto(bookmark);

  const button = page.getByRole('button', { name: 'Connect now' });
  // macOS can skip buttons in the system tab order. Check the native
  // keyboard activation there and exercise full tab order on Linux.
  await expect(button).toHaveJSProperty('tabIndex', 0);
  if (process.platform === 'darwin' && browserName !== 'chromium') {
    await button.focus();
  } else {
    await page.keyboard.press('Tab');
  }
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('try again');
  await page.getByText('Already connected?').click();
  await expect(page.getByText(/Need an invitation/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    320,
  );

  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations).toEqual([]);
});
