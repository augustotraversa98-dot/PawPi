// Remembers a screen's filters/page for this browser tab, so leaving for a
// profile and coming back (by a link or the browser's own back button) picks
// up where the person left off, without changing the URL.

export function readSessionState(key) {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeSessionState(key, value) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing: it is only not remembered.
  }
}
