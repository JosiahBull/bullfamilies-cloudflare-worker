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
    "script-src 'sha256-" + scriptHash + "'",
    'connect-src https://*.direct.bullfamilies.com',
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
};

// The public edge never contacts Oak or inspects request headers, URLs or bodies.
export default {
  fetch({ method }: Request): Response {
    if (method === 'GET' || method === 'HEAD') {
      return new Response(method === 'GET' ? page : null, { status: 403, headers });
    }
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: 'GET, HEAD' },
    });
  },
};
