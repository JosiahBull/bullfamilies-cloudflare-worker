import assert from 'node:assert/strict';
import vm from 'node:vm';

import worker from '../dist/worker.js';

export const host = 'example-app.bullfamilies.com';
const html = await worker.fetch(new Request('https://' + host)).text();
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];

type Listener = () => void | Promise<void>;
type ProbeResponse = Pick<Response, 'status' | 'redirected' | 'text'>;

interface Probe {
  url: string;
  options: RequestInit;
  resolve: (response: ProbeResponse) => void;
  reject: (error: Error) => void;
}

// Run the exact script served by the Worker. Each test controls when a probe
// finishes, a timer fires or the tab becomes visible, without network access.
export function browser(hostname = host, hidden = false) {
  const listeners = new Map<string, Listener>();
  const timers = new Map<number, Listener>();
  const calls: Probe[] = [];
  const redirects: string[] = [];

  const listen = (name: string, callback: Listener) => listeners.set(name, callback);
  const attributes = new Set<string>();
  const button = {
    disabled: false,
    addEventListener: listen,
    setAttribute: (key: string) => attributes.add(key),
    removeAttribute: (key: string) => attributes.delete(key),
    hasAttribute: (key: string) => attributes.has(key),
  };

  const status = { textContent: '' };
  const navigator = { onLine: true };
  const document = {
    hidden,
    addEventListener: listen,
    querySelector(selector: string) {
      if (selector === '.retry') return button;
      if (selector === '[role="status"]') return status;
      throw new Error('Unexpected selector: ' + selector);
    },
  };

  assert(script);
  vm.runInNewContext(script, {
    navigator,
    document,
    addEventListener: listen,
    AbortController,
    location: {
      hostname,
      pathname: '/secret',
      search: '?token=private',
      hash: '#private',
      replace: (url: string) => redirects.push(url),
    },

    // The client has one deadline and one retry timer with distinct delays.
    setTimeout(callback: Listener, delay: number) {
      timers.set(delay, callback);
      return delay;
    },
    clearTimeout: (delay: number) => timers.delete(delay),

    fetch(url: string, options: RequestInit) {
      return new Promise<ProbeResponse>((resolve, reject) => {
        calls.push({ url, options, resolve, reject });
      });
    },
  });

  function emit(name: string) {
    const callback = listeners.get(name);
    assert(callback, 'Missing listener for ' + name);
    return callback();
  }

  function advance(delay: number) {
    const callback = timers.get(delay);
    assert(callback, 'Missing timer for ' + delay + 'ms');
    timers.delete(delay);
    void callback();
  }

  function latestProbe(): Probe {
    const probe = calls.at(-1);
    assert(probe, 'Expected a connection check');
    return probe;
  }

  return {
    button,
    status,
    calls,
    emit,
    advance,
    latestProbe,
    timers,
    navigator,
    document,
    redirects,
  };
}
