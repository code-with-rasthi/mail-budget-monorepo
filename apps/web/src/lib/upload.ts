import { api, ApiError } from "./api";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export interface UploadedAsset {
  id: string;
  url: string | null;
  width: number | null;
  height: number | null;
}

/** A problem with the chosen file that can be shown before anything is sent, or null. */
export function imageProblem(file: { type: string; size: number }): string | null {
  if (!IMAGE_TYPES.includes(file.type)) return "Choose a PNG, JPG, WebP or GIF image.";
  if (file.size > MAX_IMAGE_BYTES) return "That image is over 5 MB. Choose a smaller one.";
  return null;
}

/**
 * Uploads an image for a publication: the API signs the upload, the file goes
 * straight to Cloudinary, then the API checks it and marks it ready.
 */
export async function uploadImage(publicationId: string, file: File): Promise<UploadedAsset> {
  const base = "/publications/" + publicationId + "/assets";
  const ticket = await api<{
    assetId: string;
    uploadUrl: string;
    fields: Record<string, string | number>;
  }>(base + "/uploads", {
    method: "POST",
    body: { filename: file.name || "logo", mimeType: file.type, sizeBytes: file.size },
  });
  const form = new FormData();
  for (const [key, value] of Object.entries(ticket.fields)) form.append(key, String(value));
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(ticket.uploadUrl, { method: "POST", body: form });
  } catch {
    throw new ApiError(
      0,
      "upload_failed",
      "The upload didn't go through. Check your connection and try again.",
    );
  }
  if (!res.ok)
    throw new ApiError(
      res.status,
      "upload_failed",
      "The image couldn't be uploaded. Please try again.",
    );
  return api<UploadedAsset>(base + "/" + ticket.assetId + "/complete", { method: "POST" });
}
