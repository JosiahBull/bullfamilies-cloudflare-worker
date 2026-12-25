import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

import { browser, host } from './browser.ts';

const target = 'https://example-app.direct.bullfamilies.com/';
const marker = 'bullfamilies-private-proxy-v2';

test('repeated clicks share a deadline and a late response cannot redirect', async () => {
  const tab = browser();
  const stalled = tab.latestProbe();

  await tab.emit('click');
  await tab.emit('click');
  assert.equal(tab.calls.length, 1);
  assert.match(tab.status.textContent, /Checking/);

  tab.advance(3_000);
  await flush();
  assert(stalled.options.signal?.aborted);
  assert.match(tab.status.textContent, /try again/);
  assert(!tab.button.hasAttribute('aria-busy'));

  stalled.resolve(new Response(marker));
  await flush();
  assert.deepEqual(tab.redirects, []);
});

test('an offline click stays on the page and a successful retry redirects once', async () => {
  const tab = browser();
  tab.latestProbe().reject(new TypeError('unreachable'));
  await flush();

  tab.navigator.onLine = false;
  await tab.emit('click');
  assert.match(tab.status.textContent, /offline/);
  assert.deepEqual(tab.redirects, []);

  tab.navigator.onLine = true;
  const click = tab.emit('click');
  tab.latestProbe().resolve(new Response(marker));
  await click;
  await tab.emit('focus');
  assert.deepEqual(tab.redirects, [target]);
});

test('the probe omits credentials, paths, query strings and fragments', () => {
  const { url, options } = browser().latestProbe();

  assert.equal(url, target + '.well-known/bullfamilies-connected-v2');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.mode, 'cors');
});

test('only a verified response can open the app', async () => {
  const tab = browser();
  tab.latestProbe().reject(new TypeError('unreachable'));
  await flush();

  for (const response of [
    new Response('other'),
    new Response(marker + '\n'),
    new Response(marker, { status: 403 }),
    { redirected: true, status: 200, text: async () => marker },
  ]) {
    const attempt = tab.emit('click');
    tab.latestProbe().resolve(response);
    await attempt;

    assert.match(tab.status.textContent, /try again/);
    assert.deepEqual(tab.redirects, []);
  }

  const resume = tab.emit('visibilitychange');
  tab.latestProbe().resolve(new Response(marker));
  await resume;
  assert.deepEqual(tab.redirects, [target]);
});

test('unexpected hosts and direct addresses never start a probe', () => {
  for (const name of [
    'bullfamilies.com',
    'nested.' + host,
    'a.direct.bullfamilies.com',
    'unrelated.example',
    '-bad.bullfamilies.com',
    host + '.example.com',
  ]) {
    const tab = browser(name);
    assert.equal(tab.button.disabled, true);
    assert.equal(tab.calls.length, 0);
  }
});

test('hidden tabs neither start probes nor redirect after a probe succeeds', async () => {
  const tab = browser(host, true);
  assert.equal(tab.calls.length, 0);

  tab.document.hidden = false;
  const attempt = tab.emit('visibilitychange');
  tab.document.hidden = true;
  tab.latestProbe().resolve(new Response(marker));
  await attempt;

  assert.deepEqual(tab.redirects, []);
});

test('automatic retries stop after twelve probes and manual retry stays available', async () => {
  const tab = browser();

  for (let attempt = 1; attempt <= 12; attempt++) {
    assert.equal(tab.calls.length, attempt);
    tab.latestProbe().reject(new Error('offline'));
    await flush();
    if (attempt < 12) tab.advance(5_000);
  }

  assert.equal(tab.timers.size, 0);

  const click = tab.emit('click');
  tab.latestProbe().resolve(new Response(marker));
  await click;
  assert.deepEqual(tab.redirects, [target]);
});
