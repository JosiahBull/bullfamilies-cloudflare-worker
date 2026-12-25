// Check the public wildcard, including on a Mac using Oak's split DNS.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import worker from '../dist/worker.js';

const host = 'oak-connect-check.bullfamilies.com';
const url = 'https://' + host + '/';
const expected = worker.fetch(new Request(url));
const body = await expected.text();
const curl = (...args) => execFileSync('curl', [
  '-q', '-sS', '--noproxy', '*', '--max-time', '8', ...args,
], { encoding: 'utf8' });
const answers = JSON.parse(curl('https://dns.google/resolve?type=A&name=' + host));
const ip = answers.Answer.find(record => record.type === 1).data;
assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);

for (let i = 0; ; i++) {
  try {
    const output = curl('--resolve', host + ':443:' + ip, '-D', '-', url);
    const split = output.indexOf('\r\n\r\n');
    const headers = output.slice(0, split).split('\r\n');
    assert.match(headers.shift(), /^HTTP\/\S+ 403\b/);
    const actual = new Headers(headers.map(h => [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1)]));
    for (const [key, value] of expected.headers) assert.equal(actual.get(key), value, key);
    assert(!actual.has('location') && !actual.has('set-cookie'));
    assert(output.slice(split + 4) === body, 'Public HTML differs from this build');
    console.log('Verified the public 403 page, headers and compiled client.');
    break;
  } catch (error) {
    if (i >= 9) throw error;
    await wait(3000);
  }
}
