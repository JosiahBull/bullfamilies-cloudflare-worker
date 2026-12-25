import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { isIPv4 } from 'node:net';
import { text } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';

import worker from '../dist/worker.js';

const host = 'bullfamilies-cloudflare-worker-check.bullfamilies.com';
const url = 'https://' + host + '/';
const timeoutMs = 8_000;
const maxAttempts = 10;

// A machine on Tailscale uses Oak's private resolver for this zone.
// Resolve a synthetic name publicly so the check always exercises Cloudflare.
async function publicAddress(): Promise<string> {
  const response = await fetch('https://dns.google/resolve?type=A&name=' + host, {
    signal: AbortSignal.timeout(timeoutMs),
  });

  assert(response.ok, 'Public DNS request failed');

  const result: unknown = await response.json();
  assert(result && typeof result === 'object' && 'Answer' in result);
  assert(Array.isArray(result.Answer), 'Missing DNS answers');

  const address = result.Answer.find((record) => record?.type === 1)?.data;

  assert(typeof address === 'string' && isIPv4(address), 'No public IPv4 address for ' + host);
  return address;
}

async function checkPage(address: string): Promise<void> {
  const expected = worker.fetch(new Request(url));

  // Pin only the connection address. Keep the hostname for HTTP and TLS verification.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(
      url,
      {
        family: 4,
        lookup: (_name, _options, callback) => callback(null, address, 4),
        signal: AbortSignal.timeout(timeoutMs),
      },
      resolve,
    ).on('error', reject);
  });

  const body = await text(response);
  assert.equal(response.statusCode, 403);
  assert.equal(response.headers.location, undefined);
  assert.equal(response.headers['set-cookie'], undefined);

  for (const [key, value] of expected.headers) {
    assert.equal(response.headers[key], value, key);
  }

  assert(body === (await expected.text()), 'Public HTML differs from this build');
}

const address = await publicAddress();

// Allow time for a new version to reach the public edge.
for (let attempt = 1; attempt <= maxAttempts; attempt++) {
  try {
    await checkPage(address);
    console.log('Verified the public 403 page, headers and compiled client.');
    break;
  } catch (error) {
    if (attempt === maxAttempts) throw error;
    await wait(3_000);
  }
}
