// "Do it by voice" answers out loud: one short PawPi line (never a client's name or a pet's record) is sent to
// .../voice/speak, which returns MP3 bytes, and the browser plays them.
//
// Every failure is silent on purpose — the same words are always on screen, so no sound is the worst that happens:
// 503 (no text-to-speech provider configured), 429 (rate limit), 502 (provider down), a browser that refuses to play
// without a click, or a panel the viewer closed meanwhile.

/** Stop whatever is playing and forget it. Safe to call with nothing playing. */
export function stopLine(current) {
  const playing = current?.current;
  if (!current || !playing) return;
  current.current = null;
  try {
    playing.audio.pause();
    URL.revokeObjectURL(playing.url);
  } catch {
    // already gone
  }
}

/**
 * Say one line out loud. Resolves once it has been said, or at once when it cannot be.
 * `current` is a ref holding what is playing, so a closing panel can stop it.
 */
export async function sayLine({ providerId, text, locale, current, cancelled = () => false }) {
  if (!text || typeof window === "undefined") return;
  let bytes;
  try {
    const res = await fetch(`/api/providers/${providerId}/voice/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, locale }),
    });
    if (!res.ok) return;
    bytes = await res.blob();
  } catch {
    return; // offline, or the answer never arrived
  }
  if (!bytes?.size || cancelled()) return;
  await new Promise((resolve) => {
    let url;
    try {
      url = URL.createObjectURL(bytes);
      const audio = new Audio(url);
      stopLine(current);
      if (current) current.current = { audio, url };
      const done = () => {
        stopLine(current);
        resolve();
      };
      audio.onended = done;
      audio.onerror = done;
      audio.play().catch(done); // a browser that wants a click first: no sound, no error on screen
    } catch {
      if (url) URL.revokeObjectURL(url);
      resolve();
    }
  });
}
