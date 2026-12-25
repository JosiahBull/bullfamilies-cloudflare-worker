import { connect, type RoomContext } from './room.js';
export { RunRoom } from './room.js';
import { assets } from './run-assets.js';
import { page, scriptHash } from './page.js';

const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Oak-Page': 'connect',
  'Content-Security-Policy': [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}'`,
    'connect-src https://*.direct.bullfamilies.com',
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
};

function timer(path: string, method: string): Response {
  const asset = assets[path];
  if (!asset) return new Response(null, { status: 404 });
  const [type, body] = asset;
  return new Response(method === 'HEAD' ? null : body, {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' wss://run.bullfamilies.com; media-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

// The edge never contacts Oak. Keep the generic connection response on all other hosts.
function handle(request: Request): Response;
function handle(
  request: Request,
  env: unknown,
  ctx: RoomContext,
): Response | ReturnType<typeof connect>;
function handle(request: Request, _env?: unknown, ctx?: RoomContext) {
  const { method, url } = request;
  if (method === 'GET' || method === 'HEAD') {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'run.bullfamilies.com') {
      if (pathname === '/pair' && ctx && method === 'GET') return connect(request, ctx);
      return timer(pathname, method);
    }
    return new Response(method === 'GET' ? page : null, { status: 403, headers });
  }

  return new Response(null, {
    status: 405,
    headers: { ...headers, Allow: 'GET, HEAD' },
  });
}
export default { fetch: handle };
