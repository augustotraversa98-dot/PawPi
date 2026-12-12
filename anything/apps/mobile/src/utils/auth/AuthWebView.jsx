import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { WebView } from "react-native-webview";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "./store";

const callbackUrl = "/api/auth/token";
const callbackQueryString = `callbackUrl=${callbackUrl}`;

/**
 * This renders a WebView for authentication and handles both web and native platforms.
 */
export const AuthWebView = ({ mode, proxyURL, baseURL, onPageChange, onScrollY }) => {
  // The web pages open in the app's language (without it they follow the phone setting).
  const { i18n } = useTranslation();
  const language = String(i18n?.language ?? "").slice(0, 2);
  const langQuery = language ? `&lang=${language}` : "";
  const pageURL = `${baseURL}/account/${mode}?${callbackQueryString}${langQuery}`;
  const [currentURI, setURI] = useState(pageURL);
  const { auth, setAuth, isReady } = useAuthStore();
  const isAuthenticated = isReady ? !!auth : null;
  const iframeRef = useRef(null);
  // After sign-in, AuthModal (which stays mounted) closes this window and navigates; not this component, which
  // Android unmounts with the modal before its effects can run.
  useEffect(() => {
    if (isAuthenticated) {
      return;
    }
    setURI(pageURL);
  }, [pageURL, isAuthenticated]);
  // Tells the sign-in window which account page is showing (the links inside it move between them).
  useEffect(() => {
    onPageChange?.(currentURI);
  }, [currentURI, onPageChange]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.addEventListener) {
      return;
    }
    const handleMessage = (event) => {
      // Verify the origin for security
      if (event.origin !== process.env.EXPO_PUBLIC_PROXY_BASE_URL) {
        return;
      }
      if (event.data.type === "AUTH_SUCCESS") {
        setAuth({
          jwt: event.data.jwt,
          user: event.data.user,
        });
      } else if (event.data.type === "AUTH_ERROR") {
        console.error("Auth error:", event.data.error);
      }
    };

    window.addEventListener("message", handleMessage);

    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [setAuth]);

  if (Platform.OS === "web") {
    const handleIframeError = () => {
      console.error("Failed to load auth iframe");
    };

    return (
      <iframe
        ref={iframeRef}
        title="Authentication"
        src={`${proxyURL}/account/${mode}?callbackUrl=/api/auth/expo-web-success${langQuery}`}
        style={{ width: "100%", height: "100%", border: "none" }}
        onError={handleIframeError}
      />
    );
  }
  return (
    <WebView
      sharedCookiesEnabled
      source={{
        uri: currentURI,
      }}
      headers={{
        "x-createxyz-project-group-id":
          process.env.EXPO_PUBLIC_PROJECT_GROUP_ID,
        host: process.env.EXPO_PUBLIC_HOST,
        "x-forwarded-host": process.env.EXPO_PUBLIC_HOST,
        "x-createxyz-host": process.env.EXPO_PUBLIC_HOST,
      }}
      onShouldStartLoadWithRequest={(request) => {
        if (request.url === `${baseURL}${callbackUrl}`) {
          fetch(request.url, { credentials: "include" })
            .then(async (response) => {
              if (!response.ok) {
                console.error(
                  "[AuthWebView] Token fetch failed:",
                  response.status,
                );
                return;
              }
              response.json().then((data) => {
                if (!data.jwt) {
                  console.error("[AuthWebView] Token response missing jwt");
                  return;
                }
                setAuth({ jwt: data.jwt, user: data.user });
              });
            })
            .catch((err) => {
              console.error("[AuthWebView] Token fetch error:", err);
            });
          return false;
        }
        if (request.url === currentURI) return true;

        // Add query string properly by checking if URL already has parameters
        const hasParams = request.url.includes("?");
        const separator = hasParams ? "&" : "?";
        const newURL = request.url.replaceAll(proxyURL, baseURL);
        if (newURL.endsWith(callbackUrl)) {
          setURI(newURL);
          return false;
        }
        setURI(`${newURL}${separator}${callbackQueryString}`);
        return false;
      }}
      // How far the page is scrolled, so the Apple / Google panel below can step aside once the form is scrolled.
      onScroll={onScrollY ? (event) => onScrollY(event?.nativeEvent?.contentOffset?.y ?? 0) : undefined}
      style={{ flex: 1 }}
    />
  );
};
