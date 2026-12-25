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
The exact hostname serves the app and its pairing WebSocket. It needs a proxied DNS record
of its own so clients using split DNS can reach it too.

Tap the week at the top to choose a workout. Tempo starts on week 5 and
remembers your week and cadence on this device. Pause to reveal Reset.
Reset or finish a workout before switching weeks.

| Week | Run | Walk | Rounds | Total |
| --- | --- | --- | --- | --- |
| 5 | 2 min | 30 sec | 8 | 20 min |
| 6 | 5 min | 30 sec | 4 | 22 min |
| 7 | 10 min | 30 sec | 2 | 21 min |
| 8 | 20 min | None | 1 | 20 min |

Use the buttons or type a cadence from 60 to 240 BPM. The default is 180.

For solo runs the browser assembles a single audio track from three short
spoken cues and a synthesized click. Playback drives the countdown, so background
JavaScript timers never schedule the beats. A service worker caches the app
for offline solo use.

### Run together

Choose the week on one phone and tap **Pair**. On the second phone,
tap **Pair** → **Scan a QR code**, point at the first screen and tap **Join
workout** to enable sound. Camera frames are decoded on the phone. You can
also use your phone’s camera app to open the invitation.

Once both phones say **Paired**, either runner can start the three-second
countdown, pause, resume or reset. Each phone remembers its own metronome
speed. **In sync** means the BPM settings match. **Not in sync** means
they differ. Both timers stay together either way. Tap **Paired** to see
your partner’s BPM or unpair.

Each phone estimates the Cloudflare room clock from recent low-latency
round trips. The display uses that clock directly. Web Audio schedules the
beats and cues against that same clock, using the output timestamp when
available and correcting sustained drift. Network asymmetry and unreported
headphone latency can still put the sounds slightly apart.

Pairing requires a connection. Keep both apps open for remote controls.
A phone that loses signal can keep playing and catch up when it reconnects.
Locking the screen may suspend audio or remote controls until the app wakes.
After closing or reloading the app, pair again.

A Cloudflare Durable Object coordinates each pair over `/pair`. It holds
two random device keys, the week, each runner’s BPM and timing state for up to an hour.
The QR code grants the second seat. Keep it private. Unpairing online
ends the room early. Audio stays on each device.

Run `npm run check` to test the build, timing, audio and browser controls.
