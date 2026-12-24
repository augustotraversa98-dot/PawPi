// Strips EXIF/metadata (including GPS) from a public image before it's stored. A photo posted to the feed, an
// avatar, or a pet photo is visible to anyone who can view it; if the camera embedded GPS coordinates, viewing the
// photo leaks where it was taken. Private uploads (medical records, chat) are already access-gated, so this only
// runs for public images. exif-be-gone is a zero-dependency byte-level stream transform (no image decode/re-encode),
// so it carries none of the risk a full image-processing pipeline would.
import ExifTransformer from "exif-be-gone";
import { Readable } from "node:stream";

const STRIPPABLE_MIME = new Set(["image/jpeg", "image/png"]);

export function canStripExif(mimeType) {
  return STRIPPABLE_MIME.has(mimeType);
}

/** Returns new bytes with EXIF/metadata chunks removed. Never throws: falls back to the original bytes. */
export async function stripExif(bytes) {
  try {
    const chunks = [];
    await new Promise((resolve, reject) => {
      const transformer = new ExifTransformer();
      transformer.on("data", (chunk) => chunks.push(chunk));
      transformer.on("end", resolve);
      transformer.on("error", reject);
      Readable.from(Buffer.from(bytes)).pipe(transformer);
    });
    return Buffer.concat(chunks);
  } catch (error) {
    console.error("[stripExif] failed, storing original bytes:", error?.message || error);
    return Buffer.from(bytes);
  }
}
