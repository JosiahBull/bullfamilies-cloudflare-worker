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

## Run timer

[Tempo](https://run.bullfamilies.com/) is the only public app on this Worker.
The exact hostname serves a fixed set of files. It needs a proxied DNS record
of its own so clients using split DNS can reach it too.

Tap **Start workout** for eight rounds of two minutes running and 30 seconds
walking. Use the buttons or type a cadence from 60 to 240 BPM. The default
is 180. Tempo remembers it on the device. Pause to reveal the reset button.

The browser assembles a single audio track from three short spoken cues
and a synthesized click. Playback position drives the countdown, so background
JavaScript timers never schedule the beats. A service worker caches the app
for offline use. No workout data is sent to a server.

Run `npm run check` to test the build, timing, audio and browser controls.
