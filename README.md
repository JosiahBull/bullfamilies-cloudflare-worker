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

The [Check Worker workflow](.github/workflows/check.yml) runs on pull requests, pushes to `main` and manual dispatches. Pull requests only run checks. After checks pass on the current tip of `main`, GitHub Actions uploads the compiled Worker with the commit SHA as its message and deploys that exact version at 100%. Releases are serialized. To redeploy, run the workflow on `main`.

The last step checks the public page against this build, including its 403 status, HTML and security headers. It resolves a neutral hostname through public DNS and uses curl with TLS verification, even on a network using split DNS. A failed smoke test marks the release red and requires investigation. It does not automatically roll back.

### Credentials and scope

- Set the Actions variable `CLOUDFLARE_ACCOUNT_ID` to the account hosting `oak-connect`.
- Store the deployment token as the Actions secret `CLOUDFLARE_API_TOKEN`. To rotate it, open Cloudflare → oak-connect → Settings → Builds → API token for external CI/CD. Keep only Individual Workers Editor for oak-connect and remove the zone scope. Replace the secret, verify a release, then revoke the previous token.
- The workflow supplies the token only to the release step. Keep repository write access limited to trusted maintainers.
- The versions commands preserve the existing route, DNS, private proxy and Worker settings. Keep workers.dev, preview URLs and observability disabled. Changes to routes in Wrangler configuration require separate provisioning.

### Manual release and recovery

For a manual release from a clean, up-to-date `main` checkout with the correct Cloudflare credentials, run `npm ci --ignore-scripts` and `npm run deploy`. This runs checks, publishes and verifies the public response. To repeat only the public verification, run `npm run build && npm run smoke`.

For recovery, roll back to the last good version in Cloudflare → oak-connect → Deployments. Revert the offending commit on `main` so the next release preserves the fix.
