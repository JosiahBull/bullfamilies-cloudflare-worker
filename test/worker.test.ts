import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import worker from '../dist/worker.js';

const url = 'https://example-app.bullfamilies.com/';
const page = worker.fetch(new Request(url));
const html = await page.text();

test('public requests never reveal routes or reflect request data', async () => {
  for (const name of ['example-app', 'made-up', 'alias', 'a', 'x'.repeat(63)]) {
    const host = name + '.bullfamilies.com';
    const request = new Request('https://' + host + '/reset?token=sentinel', {
      headers: { Cookie: 'id=sentinel', Authorization: 'Bearer sentinel' },
    });

    const response = worker.fetch(request);

    assert.equal(response.status, 403);
    assert.equal(await response.text(), html);
    assert(!html.includes('sentinel'));
    assert(!html.includes(host));
    assert(!response.headers.has('set-cookie'));
    assert(!response.headers.has('location'));
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-oak-page'), 'connect');
  }
});

test('the page includes its artwork, styles and a single CSP-authorised script', () => {
  assert.match(html, /<svg\b/);
  assert.match(html, /<style>.*?\.retry/s);
  assert.doesNotMatch(html, /<!-- (STYLES|OAK|CLIENT) -->|<link\b|\bsrc=/);
  assert.equal(html.match(/<script\b/g)?.length, 1);

  // Hash the served bytes so a template whitespace change cannot break the button.
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert(script);

  const hash = createHash('sha256').update(script).digest('base64');
  const policy = page.headers.get('content-security-policy');

  assert(policy);
  assert(policy.includes("script-src 'sha256-" + hash + "'"));
  assert(policy.includes('connect-src https://*.direct.bullfamilies.com;'));
});

test('HEAD is empty and unsupported methods return 405', async () => {
  for (const method of ['HEAD', 'POST', 'PUT', 'OPTIONS', 'PATCH', 'DELETE']) {
    const response = worker.fetch(new Request(url, { method }));

    assert.equal(response.status, method === 'HEAD' ? 403 : 405);
    assert.equal(response.headers.get('allow'), method === 'HEAD' ? null : 'GET, HEAD');
    assert.equal(await response.text(), '');
  }
});
