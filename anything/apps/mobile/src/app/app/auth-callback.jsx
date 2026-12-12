import { useEffect } from "react";
import * as Linking from "expo-linking";
import { Redirect } from "expo-router";
import { deliverAuthReturn } from "@/utils/auth/socialAuthShared";

// The Android App Link sign-in return (https://www.pawpi.info/app/auth-callback#token=…, see utils/auth/socialAuthShared
// authReturnUrl). On Android the browser session never hears about this link, so this route hands the URL (with its
// #token) to the Google sign-in in progress, if any; with none in progress it is ignored. Then go to the entry point,
// which routes by session, so the router never shows "page not found" or keeps the token in its state.
export default function AppLinkAuthCallback() {
  useEffect(() => {
    try {
      deliverAuthReturn(Linking.getLinkingURL());
    } catch {
      // nothing to hand over
    }
  }, []);
  return <Redirect href="/" />;
}
