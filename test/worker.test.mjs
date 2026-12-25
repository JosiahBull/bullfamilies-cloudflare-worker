import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import vm from 'node:vm';
import worker from '../dist/worker.js';

const host = 'example-app.bullfamilies.com';
const target = 'https://example-app.direct.bullfamilies.com/';
const html = await worker.fetch(new Request('https://' + host)).text();
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

test('public requests never reveal routes or reflect request data', async () => {
  for (const name of ['example-app', 'made-up', 'alias', 'a', 'x'.repeat(63)]) {
    const request = new Request('https://' + name + '.bullfamilies.com/reset?token=sentinel', {
      headers: { Cookie: 'id=sentinel', Authorization: 'Bearer sentinel' },
    });
    const response = worker.fetch(request);
    assert.equal(response.status, 403);
    assert.equal(await response.text(), html);
    assert(!html.includes('sentinel'));
    assert(!html.includes(name + '.bullfamilies.com'));
    assert(!response.headers.has('set-cookie'));
    assert(!response.headers.has('location'));
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('x-oak-page'), 'connect');
    const policy = response.headers.get('content-security-policy');
    const hash = createHash('sha256').update(script).digest('base64');
    assert(policy.includes("script-src 'sha256-" + hash + "'"));
    assert(policy.includes('connect-src https://*.direct.bullfamilies.com;'));
    assert.equal(html.match(/<script/g).length, 1);
  }
});

test('HEAD is empty and unsafe methods return 405', async () => {
  for (const method of ['HEAD', 'POST', 'PUT', 'OPTIONS', 'PATCH', 'DELETE']) {
    const res = worker.fetch(new Request('https://' + host, { method }));
    assert.equal(res.status, method === 'HEAD' ? 403 : 405);
    assert.equal(res.headers.get('allow'), method === 'HEAD' ? null : 'GET, HEAD');
    assert.equal(await res.text(), '');
  }
});

const flush = () => new Promise(resolve => setImmediate(resolve));

function browser(hostname = host, hidden = false) {
  const events = {};
  const listen = (name, cb) => { events[name] = cb; };
  const attrs = new Set();
  const button = {
    addEventListener: listen,
    setAttribute: key => attrs.add(key),
    removeAttribute: key => attrs.delete(key),
    hasAttribute: key => attrs.has(key),
  };
  const status = {};
  const calls = [];
  const redirects = [];
  const timers = new Map();
  const navigator = { onLine: true };
  const document = {
    hidden, addEventListener: listen,
    querySelector: selector => selector === '.retry' ? button : status,
  };
  const ctx = {
    navigator, document, addEventListener: listen, AbortController,
    location: { hostname, pathname: '/secret', search: '?token=private', hash: '#private',
      replace: url => redirects.push(url) },
    setTimeout: (fn, delay) => { timers.set(delay, fn); return delay; },
    clearTimeout: delay => timers.delete(delay),
    fetch: (url, options) => new Promise((resolve, reject) => {
      calls.push({ url, options, resolve, reject });
    }),
  };
  vm.runInNewContext(script, ctx);
  return { button, status, calls, events, timers, navigator, document, redirects, attrs };
}

const marker = 'oak-private-proxy-v2';
test('stalled and disconnected clicks remain on the page, then retry once', async () => {
  const b = browser();
  await b.events.click();
  await b.events.click();
  assert.equal(b.calls.length, 1);
  assert.match(b.status.textContent, /Checking/);
  b.timers.get(3000)();
  await flush();
  assert(b.calls[0].options.signal.aborted);
  assert.match(b.status.textContent, /try again/);
  assert.equal(b.attrs.size, 0);
  b.calls[0].resolve(new Response(marker));
  await flush();
  b.navigator.onLine = false;
  await b.events.click();
  assert.match(b.status.textContent, /offline/);
  assert.deepEqual(b.redirects, []);
  b.navigator.onLine = true;
  const click = b.events.click();
  b.calls.at(-1).resolve(new Response(marker));
  await click;
  await b.events.focus();
  assert.deepEqual(b.redirects, [target]);
});

test('probe omits credentials and only a verified response can reconnect', async () => {
  const b = browser();
  const { url, options } = b.calls[0];
  assert.equal(url, target + '.well-known/oak-connected-v2');
  assert.deepEqual([options.credentials, options.redirect, options.referrerPolicy,
    options.cache, options.mode], ['omit', 'error', 'no-referrer', 'no-store', 'cors']);
  b.calls[0].reject(new TypeError('unreachable'));
  await flush();
  for (const response of [new Response('other'), new Response(marker, { status: 403 }),
    { redirected: true, status: 200, text: async () => marker }]) {
    const attempt = b.events.click();
    b.calls.at(-1).resolve(response);
    await attempt;
    assert.match(b.status.textContent, /try again/);
    assert.deepEqual(b.redirects, []);
  }
  const resume = b.events.visibilitychange();
  b.calls.at(-1).resolve(new Response(marker));
  await resume;
  assert.deepEqual(b.redirects, [target]);
});

test('no loops, unexpected hosts, or hidden-tab redirects', async () => {
  for (const name of ['bullfamilies.com', 'nested.' + host, 'a.direct.bullfamilies.com',
    'unrelated.example', '-bad.bullfamilies.com', host + '.example.com']) {
    const b = browser(name);
    assert.equal(b.button.disabled, true);
    assert.equal(b.calls.length, 0);
  }
  const b = browser(host, true);
  assert.equal(b.calls.length, 0);
  b.document.hidden = false;
  const attempt = b.events.visibilitychange();
  b.document.hidden = true;
  b.calls[0].resolve(new Response(marker));
  await attempt;
  assert.deepEqual(b.redirects, []);
});

test('automatic retries stop after twelve probes, manual retry stays available', async () => {
  const b = browser();
  for (let i = 1; i <= 12; i++) {
    assert.equal(b.calls.length, i);
    b.calls.at(-1).reject(new Error('offline'));
    await flush();
    if (i < 12) b.timers.get(5000)();
  }
  assert.equal(b.timers.size, 0);
  const click = b.events.click();
  b.calls.at(-1).resolve(new Response(marker));
  await click;
  assert.deepEqual(b.redirects, [target]);
});
