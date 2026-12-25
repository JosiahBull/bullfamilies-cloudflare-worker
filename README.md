# Oak Connect

A Cloudflare Worker returns the same private-network connection page for every public hostname on the wildcard route. Only the visitor’s browser checks the corresponding private address. The Worker has no credentials, app list or upstream fetch.

## Development

Use Node 24 and npm. Run `npm ci --ignore-scripts` and `npm run check` for a clean build, tests and a Wrangler deployment dry run. `npm run dev` starts a local Worker. Localhost deliberately disables the private probe.

- `src/worker.ts` sets the response status and security headers.
- `src/page.html` contains the page and artwork.
- `src/client.ts` handles visibility, connection checks, timeouts and retries.
- `npm run build` runs TypeScript and a small renderer that embeds the browser code and derives its CSP hash. Generated files stay in `dist/`.

Only a single valid label may select a destination. The client drops paths, queries and fragments, omits credentials and referrers, refuses redirects and waits up to three seconds for the private marker. Manual retries remain available after automatic retries stop.

## Release

Open a pull request and review the Check Worker result. Keep production on main. The deployment target is the existing oak-connect Worker. Keep workers.dev, previews and observability disabled. DNS and the private proxy are managed separately.

For an authenticated manual release from a clean main checkout, run `npm run deploy`, then `npm run smoke`. The smoke test resolves a neutral hostname through public DNS, uses a verified TLS connection and checks the live HTML and headers. The smoke test needs curl. Do not place API tokens in source files or build output.

For recovery, roll back to the previous good version in Cloudflare Workers → oak-connect → Deployments. Revert the offending commit before deploying main again.
