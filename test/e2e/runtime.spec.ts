import { test, expect } from '@playwright/test';

const local = 'http://127.0.0.1:8793/';

test('Wrangler serves the same private page for arbitrary paths and rejects writes', async ({
  request,
}) => {
  const page = await request.get(local);
  expect(page.status()).toBe(403);
  expect(page.headers()['cache-control']).toContain('no-store');
  expect(page.headers()['x-oak-page']).toBe('connect');

  const nested = await request.get(local + 'reset?token=sentinel');
  expect(nested.status()).toBe(403);
  expect(await nested.text()).toEqual(await page.text());

  const head = await request.head(local);
  expect(head.status()).toBe(403);
  expect(await head.text()).toBe('');

  const post = await request.post(local);
  expect(post.status()).toBe(405);
  expect(post.headers().allow).toBe('GET, HEAD');
});
