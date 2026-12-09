import * as React from "react";
import { Image as ExpoImage } from "expo-image";

// A drop-in for react-native's <Image> on photos that come from the network (adoption listings, storefronts,
// provider posts, notification avatars, …). Same props as <Image> (source, style, resizeMode, onError, testID,
// accessibility props).
//
// Why: react-native's Image decodes the full file and never retries. A large photo (an older upload can be
// several MB and 4000 px wide) loaded slowly and, when the request failed or timed out, stayed blank until
// the screen was reopened. expo-image (already used by the feed) downsamples to the view's size, keeps a
// memory + disk cache, fades in, and here retries a failed load once before giving up.
//
// The box keeps its style (and its sand background, where the caller sets one) while the photo loads, so
// nothing jumps.

const FIT = { cover: "cover", contain: "contain", stretch: "fill", center: "none", repeat: "cover" };
const MAX_RETRIES = 1;

export default function RemoteImage({ source, resizeMode, contentFit, onError, ...props }) {
  const uri = typeof source === "object" && source ? source.uri : undefined;
  const [attempt, setAttempt] = React.useState(0);

  // A new photo starts with a fresh retry budget.
  React.useEffect(() => {
    setAttempt(0);
  }, [uri]);

  const handleError = React.useCallback(
    (event) => {
      if (uri && attempt < MAX_RETRIES) {
        setAttempt((n) => n + 1);
        return;
      }
      onError?.(event);
    },
    [uri, attempt, onError],
  );

  return (
    <ExpoImage
      // Remounting is what makes expo-image request the photo again after a failure.
      key={`${uri ?? ""}#${attempt}`}
      source={source}
      contentFit={contentFit ?? FIT[resizeMode] ?? "cover"}
      cachePolicy="memory-disk"
      transition={150}
      recyclingKey={uri}
      onError={handleError}
      {...props}
    />
  );
}
