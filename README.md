# bullfamilies-cloudflare-worker

This Worker helps you open private apps on `bullfamilies.com` after you join Tailscale, even if your browser cached Cloudflare’s address.

## How split DNS works

```mermaid
flowchart TD
    lookup["Look up app.bullfamilies.com"]
    lookup -->|On Tailscale| oak["Oak DNS returns the private proxy address"]
    lookup -->|Off Tailscale| publicDNS["Public DNS returns a Cloudflare address"]
    oak --> app["Browser opens the app"]
    publicDNS --> page["Cloudflare shows the connection page"]
    page --> check["Browser checks app.direct.bullfamilies.com over HTTPS"]
    check -->|Verified within 3 seconds| app
    check -->|Check fails| stay["Stay on the page and retry"]
```

Both DNS servers point the `direct` name to Oak’s private proxy. You need Tailscale to reach it.
