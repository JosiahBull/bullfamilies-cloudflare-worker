// A classic inline browser script. The build hashes the emitted JS for the CSP.
(() => {
  const probeTimeoutMs = 3_000;
  const retryDelayMs = 5_000;
  const maxAttempts = 12;

  const button = document.querySelector<HTMLButtonElement>('.retry')!;
  const status = document.querySelector<HTMLElement>('[role="status"]')!;

  // Accept one app label. A direct hostname must never start a redirect loop.
  const match = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.bullfamilies\.com$/.exec(
    location.hostname,
  );
  if (!match) {
    status.textContent = 'Check the address and open your original bookmark.';
    button.disabled = true;
    return;
  }

  // Never copy credentials, paths, queries or fragments from the public request.
  const target = 'https://' + match[1] + '.direct.bullfamilies.com/';
  const failed = 'Can’t reach Oak yet. Connect to Tailscale and try again.';

  let retry: number | undefined;
  let checking = false;
  let leaving = false;
  let attempts = 0;

  async function reachable(signal: AbortSignal): Promise<boolean> {
    const response = await fetch(target + '.well-known/bullfamilies-connected-v2', {
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    });

    if (response.status !== 200 || response.redirected) return false;

    // Accept either exact response only while the private proxy switches markers.
    const marker = await response.text();
    return marker === 'bullfamilies-private-proxy-v2' || marker === 'oak-private-proxy-v2';
  }

  async function check(manual = false): Promise<void> {
    if (leaving || document.hidden) return;
    clearTimeout(retry);

    if (manual) {
      status.textContent = 'Checking your connection…';
      button.setAttribute('aria-busy', 'true');
    }

    // A click during an automatic probe shares the same three-second deadline.
    if (checking) return;

    if (navigator.onLine === false) {
      status.textContent = 'You’re offline. Check your internet connection and try again.';
      button.removeAttribute('aria-busy');
      return;
    }

    checking = true;
    const controller = new AbortController();
    let timeout: number | undefined;

    try {
      const deadline = new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => {
          resolve(false);
          controller.abort();
        }, probeTimeoutMs);
      });

      const valid = await Promise.race([reachable(controller.signal), deadline]);
      if (valid && !document.hidden && !controller.signal.aborted) {
        status.textContent = 'Connected. Opening…';
        leaving = true;
        location.replace(target);
      }
    } catch {
      // Off-tailnet connections and browser-denied local requests are expected.
      leaving = false;
    } finally {
      clearTimeout(timeout);
      checking = false;

      if (!leaving && button.hasAttribute('aria-busy')) {
        status.textContent = failed;
      }

      button.removeAttribute('aria-busy');

      // Exhausting the retry budget still leaves the button and focus events active.
      if (!leaving && ++attempts < maxAttempts) {
        retry = setTimeout(() => check(), retryDelayMs);
      }
    }
  }

  button.addEventListener('click', () => check(true));

  for (const event of ['online', 'pageshow', 'focus']) {
    addEventListener(event, () => check());
  }
  document.addEventListener('visibilitychange', () => check());

  void check();
})();
