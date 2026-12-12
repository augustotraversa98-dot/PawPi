import * as React from "react";
import { Platform } from "react-native";
import { downscaleImageAsset, withResolvedImageSize } from "@/utils/downscaleImageAsset";
import { tryDirectUpload } from "@/utils/directUpload";

// Native FormData can only stream file parts from a uri, so raw bytes are
// wrapped as a base64 data: uri on native (web uses a real Blob instead).
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// Uploads get their own, longer deadline. The 15 s first-party deadline in __create/fetch.ts is cleared only when
// the response HEADERS arrive, and for a multipart POST the server answers after it has read the whole body - so a
// multi-MB file on a mobile connection was aborted mid-upload (the object had often already been stored, leaving an
// orphan and no row). A caller-supplied signal is respected as-is by that wrapper; normal calls keep the 15 s deadline.
export const UPLOAD_TIMEOUT_MS = 120_000;

// Same cap as the server (web/src/app/api/utils/uploadValidation.js MAX_UPLOAD_BYTES). A picked file the pickers
// already know is bigger (asset.size from the document picker, asset.fileSize from the image picker) is refused
// before minutes of upload on mobile data end in a 413; the result carries tooLarge: true so the caller can say
// "too big" instead of a generic failure (R6-3-05).
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
// Private files (vet documents, health photos) have a lower cap on the server: MAX_PRIVATE_UPLOAD_BYTES there.
export const MAX_PRIVATE_UPLOAD_BYTES = 10 * 1024 * 1024;

function tooLargeError() {
  const error = new Error("Upload failed: File too large.");
  error.tooLarge = true;
  return error;
}

function useUpload() {
  const [loading, setLoading] = React.useState(false);
  const upload = React.useCallback(async (input) => {
    try {
      // (AUDIT A-27) Do not log the raw upload input — it can carry file URIs
      // and, for URL inputs, the source media URL.
      setLoading(true);
      let response;

      // (AUDIT A-04) Private mode: medical/chat callers pass { visibility:
      // "private", petId }. The file then goes to the PRIVATE bucket
      // (media-private) under an owner-scoped key and the server returns { key }
      // instead of { url } — the caller stores the KEY and renders it later
      // through GET /api/media?key=… (auth-gated + short-lived signed URL). All
      // upload shapes route through postForm so this applies uniformly; the
      // default (no visibility) is the unchanged public path.
      const isPrivate = input?.visibility === "private";
      const petId = input?.petId;
      const postForm = async (formData) => {
        if (isPrivate) {
          formData.append("visibility", "private");
          if (petId != null) formData.append("petId", String(petId));
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
        try {
          return await fetch("/api/upload", {
            method: "POST",
            body: formData,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      };

      if ("reactNativeAsset" in input && input.reactNativeAsset) {
        let asset = input.reactNativeAsset;
        console.log("[useUpload] React Native asset detected");
        console.log("[useUpload] Asset URI:", asset.uri);
        console.log("[useUpload] Asset name:", asset.name);
        console.log("[useUpload] Asset mimeType:", asset.mimeType);

        if (asset.file) {
          console.log(
            "[useUpload] Asset has file property, using FormData upload",
          );
          const formData = new FormData();
          formData.append("file", asset.file);

          response = await postForm(formData);
        } else {
          console.log(
            "[useUpload] Asset has no file property, uploading bytes to /api/upload",
          );

          // Upload the file bytes to our backend, which stores them in Supabase
          // Storage (service_role key stays server-side) and returns the public URL.
          // Native only: shrink a full-resolution camera photo first (perf audit 2026-10-23, F4.2). Returns the
          // asset unchanged for anything it should not touch, and on any failure.
          // An asset without width/height (most callers pass just the uri) gets its size read from the file first.
          if (Platform.OS !== "web") {
            asset = await downscaleImageAsset(await withResolvedImageSize(asset), input.downscale);
          }
          const pickedBytes = Number(asset.size ?? asset.fileSize);
          if (asset.uri === input.reactNativeAsset.uri && pickedBytes > (isPrivate ? MAX_PRIVATE_UPLOAD_BYTES : MAX_UPLOAD_BYTES)) throw tooLargeError();
          const fileName = asset.name ?? asset.uri.split("/").pop() ?? "upload";
          // Native: send the bytes straight to storage when the server offers it (utils/directUpload); null means
          // "not available here", and the classic multipart upload below runs as before.
          if (Platform.OS !== "web") {
            response = await tryDirectUpload({
              uri: asset.uri,
              fileName,
              // No declared type: the server decides from the file name (a .mov is never sent as "image/jpeg").
              mimeType: asset.mimeType ?? "",
              size: asset.uri === input.reactNativeAsset.uri ? pickedBytes : null,
              isPrivate,
              petId,
            });
          }
          const formData = new FormData();
          if (response) {
            // handled below, like any /api/upload answer
          } else if (Platform.OS === "web") {
            // Browser FormData can't consume RN's { uri, name, type } shape — it
            // stringifies it to "[object Object]" and the server rejects it with
            // 400 "file is required". Fetch the uri (data: / blob: / http:) into a
            // real Blob so the backend receives an actual file.
            const blob = await fetch(asset.uri).then((r) => r.blob());
            formData.append("file", blob, fileName);
          } else {
            // React Native's FormData streams the file straight from its uri.
            formData.append("file", {
              uri: asset.uri,
              name: fileName,
              type: asset.mimeType ?? "image/jpeg",
            });
          }

          if (!response) response = await postForm(formData);
        }
      } else if ("url" in input) {
        console.log("[useUpload] URL input detected:", input.url);
        // /api/upload only accepts multipart form-data with a `file` field, so
        // wrap the URL's contents as a file part (web needs a real Blob; native
        // FormData streams http(s)/data: uris directly).
        const fileName = input.url.split("/").pop()?.split("?")[0] || "upload";
        const formData = new FormData();
        if (Platform.OS === "web") {
          const blob = await fetch(input.url).then((r) => r.blob());
          formData.append("file", blob, fileName);
        } else {
          formData.append("file", {
            uri: input.url,
            name: fileName,
            type: "application/octet-stream",
          });
        }

        response = await postForm(formData);
      } else if ("base64" in input) {
        console.log("[useUpload] Base64 input detected");
        const dataUri = input.base64.startsWith("data:")
          ? input.base64
          : `data:application/octet-stream;base64,${input.base64}`;
        const mimeType =
          dataUri.match(/^data:([^;,]+)/)?.[1] || "application/octet-stream";
        const formData = new FormData();
        if (Platform.OS === "web") {
          const blob = await fetch(dataUri).then((r) => r.blob());
          formData.append("file", blob, "upload");
        } else {
          formData.append("file", {
            uri: dataUri,
            name: "upload",
            type: mimeType,
          });
        }

        response = await postForm(formData);
      } else {
        console.log("[useUpload] Buffer input detected");
        const formData = new FormData();
        if (Platform.OS === "web") {
          formData.append("file", new Blob([input.buffer]), "upload");
        } else {
          formData.append("file", {
            uri: `data:application/octet-stream;base64,${arrayBufferToBase64(input.buffer)}`,
            name: "upload",
            type: "application/octet-stream",
          });
        }

        response = await postForm(formData);
      }

      if (response) {
        console.log("[useUpload] Fetch response status:", response.status);
        if (!response.ok) {
          const errorText = await response.text().catch(() => "");
          // A video the server read and refused (longer than a daily video, or not readable): its code lets the
          // caller say exactly that instead of "too large" or "try again".
          let code = null;
          try {
            code = JSON.parse(errorText)?.code ?? null;
          } catch {
            code = null;
          }
          // A PDF the server refused for safety (locked, or with scripts / attached files): utils/fileSafety there.
          if (code === "video_too_long" || code === "video_unreadable" || String(code).startsWith("pdf_")) {
            const error = new Error(`Upload failed: ${code}`);
            error.code = code;
            throw error;
          }
          if (response.status === 413) {
            console.error("[useUpload] ERROR: File too large (413)");
            throw tooLargeError();
          }
          console.error("[useUpload] ERROR: Upload failed");
          console.error("[useUpload] Status:", response.status);
          console.error("[useUpload] Response:", errorText);
          throw new Error(`Upload failed: ${response.status} ${errorText}`);
        }

        const data = await response.json();
        // (AUDIT A-27) Do not log the returned media URL — for the private
        // medical/chat buckets the URL is a long-lived bearer credential.
        // (AUDIT A-04) Private uploads return { key } (no url); public uploads
        // return { url }. Surface both so callers store whichever they got —
        // key-bearing callers persist data.key and render via GET /api/media.
        return {
          url: data.url ?? null,
          key: data.key ?? null,
          mimeType: data.mimeType || null,
        };
      }
    } catch (uploadError) {
      console.error("[useUpload] ========================================");
      console.error("[useUpload] FATAL ERROR:");
      console.error("[useUpload] Error:", uploadError);
      console.error("[useUpload] Error message:", uploadError.message);
      console.error("[useUpload] Error stack:", uploadError.stack);
      console.error("[useUpload] ========================================");

      if (uploadError instanceof Error) {
        if (uploadError.tooLarge) return { error: uploadError.message, tooLarge: true };
        return uploadError.code ? { error: uploadError.message, code: uploadError.code } : { error: uploadError.message };
      }
      if (typeof uploadError === "string") {
        return { error: uploadError };
      }
      return { error: "Upload failed" };
    } finally {
      setLoading(false);
    }
  }, []);

  return [upload, { loading }];
}

export { useUpload };
export default useUpload;
