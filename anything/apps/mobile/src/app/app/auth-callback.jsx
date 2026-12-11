import { Redirect } from "expo-router";

// The Android App Link sign-in return (https://www.pawpi.info/app/auth-callback#token=…, see utils/auth/socialAuthShared
// authReturnUrl). The sign-in itself reads the URL through WebBrowser.openAuthSessionAsync; the router also receives the
// link, and must not show "page not found" or keep the token in its state: go to the entry point, which routes by session.
export default function AppLinkAuthCallback() {
  return <Redirect href="/" />;
}
