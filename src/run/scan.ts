export function invitation(value: string) {
  const prefix = location.origin + '/#pair=';
  if (!value.startsWith(prefix)) return null;
  return /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.([5-8])$/.exec(
    value.slice(prefix.length),
  );
}

// Camera frames stay in memory on this device. Only Tempo invitations are
// accepted, and scanning never navigates to the URL encoded in a QR code.
export function scan(
  video: HTMLVideoElement,
  status: Element,
  found: (match: RegExpExecArray) => void,
) {
  const play = document.querySelector<HTMLButtonElement>('#preview')!;
  const controller = new AbortController();
  let timer: number | undefined;
  let stream: MediaStream | undefined;
  const close = () => {
    controller.abort();
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    video.hidden = true;
    play.hidden = true;
    play.onclick = null;
  };
  window.addEventListener('pagehide', close, { signal: controller.signal });
  async function open() {
    status.textContent = 'Point your camera at the other phone’s Tempo code.';
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    if (controller.signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    video.hidden = false;
    video.muted = true;
    video.srcObject = stream;
    try {
      await video.play();
    } catch (e) {
      // Some mobile browsers require a second gesture after permission.
      if (
        controller.signal.aborted ||
        !(e instanceof DOMException) ||
        e.name !== 'NotAllowedError'
      )
        throw e;
      play.hidden = false;
      await new Promise<void>((resolve, reject) => {
        play.onclick = () => {
          play.hidden = true;
          video.play().then(resolve, reject);
        };
      });
    }
    const { default: decode } = await import('./decode.js');
    const canvas = document.createElement('canvas');
    const size = 480;
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    function read() {
      if (controller.signal.aborted) return;
      const { videoWidth: w, videoHeight: h } = video;
      const side = Math.min(w, h);
      if (side && video.readyState >= 2) {
        ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
        const qr = decode(ctx.getImageData(0, 0, size, size).data, size, size, {
          inversionAttempts: 'dontInvert',
        });
        if (qr) {
          const match = invitation(qr.data);
          if (match) {
            close();
            found(match);
            return;
          }
          status.textContent = 'That isn’t a Tempo code. Scan the code under Pair.';
        }
      }
      timer = window.setTimeout(read, 120);
    }
    read();
  }
  void open().catch(() => {
    if (controller.signal.aborted) return;
    close();
    status.textContent =
      'Camera unavailable. Allow camera access and try again, or use your phone’s camera app.';
  });
  return close;
}
