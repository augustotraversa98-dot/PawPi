// accountPrivacy: the owner's "Private account" choice (server: /api/me/account-privacy, migration 0191).
//
// Public (the default): anyone signed in sees the owner's pets' moments, followers and details. Private: only people the
// owner accepts do; everyone else sees the name, handle and photo and can send a follow request (answered in the bell).
// Health records are never shared either way. Never throws: Settings must always render.

export const ACCOUNT_PRIVACY_PATH = "/api/me/account-privacy";

/** @returns {Promise<{ isPrivate: boolean, available: boolean }>} available: false until the server supports it */
export async function getAccountPrivacy() {
  try {
    const res = await fetch(ACCOUNT_PRIVACY_PATH);
    if (!res.ok) return { isPrivate: false, available: false };
    const data = await res.json();
    return { isPrivate: data?.isPrivate === true, available: data?.available === true };
  } catch {
    return { isPrivate: false, available: false };
  }
}

/** @returns {Promise<boolean>} whether the server saved the choice */
export async function setAccountPrivacy(isPrivate) {
  try {
    const res = await fetch(ACCOUNT_PRIVACY_PATH, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPrivate: !!isPrivate }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
