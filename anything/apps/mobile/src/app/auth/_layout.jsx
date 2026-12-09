import { Stack } from "expo-router";

export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="expo-web-success" />
    </Stack>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
