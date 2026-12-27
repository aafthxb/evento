/**
 * Canonical site-wide image upload validation policy constants & client helpers.
 *
 * Mirrored from `backend/config/upload_policy.py` so UI hints, client-side
 * checks, and API validation never drift.
 */

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_IMAGE_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
] as const;

export const IMAGE_UPLOAD_ACCEPT = "image/jpeg,image/png,image/webp";

/** Byte caps (raw image bytes; decoded bytes for base64 data URIs). */
export const GENERAL_IMAGE_MAX_BYTES = 1 * 1024 * 1024; // 1 MB
export const AVATAR_IMAGE_MAX_BYTES = 512 * 1024; // 512 KB
export const BUG_REPORT_SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_IMAGE_FORMAT_LABEL = "JPEG, PNG, or WebP";
export const GENERAL_IMAGE_MAX_LABEL = "1 MB";
export const AVATAR_IMAGE_MAX_LABEL = "512 KB";
export const BUG_REPORT_SCREENSHOT_MAX_LABEL = "5 MB";

export type ImageUploadKind = "general" | "avatar" | "bug_screenshot";

export function getMaxImageBytes(kind: ImageUploadKind): number {
  if (kind === "avatar") return AVATAR_IMAGE_MAX_BYTES;
  if (kind === "bug_screenshot") return BUG_REPORT_SCREENSHOT_MAX_BYTES;
  return GENERAL_IMAGE_MAX_BYTES;
}

export function getMaxImageLabel(kind: ImageUploadKind): string {
  if (kind === "avatar") return AVATAR_IMAGE_MAX_LABEL;
  if (kind === "bug_screenshot") return BUG_REPORT_SCREENSHOT_MAX_LABEL;
  return GENERAL_IMAGE_MAX_LABEL;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type ImageValidationResult =
  | { valid: true }
  | { valid: false; error: string };

const UNSUPPORTED_FORMAT_ERROR = `Unsupported image format. Allowed formats: ${ALLOWED_IMAGE_FORMAT_LABEL}.`;

function getFileExtension(name: string): string {
  const lastDot = name.lastIndexOf(".");
  if (lastDot < 0) return "";
  return name.slice(lastDot).trim().toLowerCase();
}

export function validateImageFileFormat(file: File): ImageValidationResult {
  if (!file || file.size === 0) {
    return { valid: false, error: "Selected image file is empty." };
  }

  const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
  const hasAllowedMime =
    normalizedMime.length > 0 &&
    (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(normalizedMime);

  if (normalizedMime.length > 0 && !hasAllowedMime) {
    return { valid: false, error: UNSUPPORTED_FORMAT_ERROR };
  }

  const ext = getFileExtension(file.name || "");
  const hasAllowedExt =
    ext.length > 0 &&
    (ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext);

  if (ext.length > 0 && !hasAllowedExt) {
    return { valid: false, error: UNSUPPORTED_FORMAT_ERROR };
  }

  if (!hasAllowedMime && !hasAllowedExt) {
    return { valid: false, error: UNSUPPORTED_FORMAT_ERROR };
  }

  return { valid: true };
}

export function validateImageFile(
  file: File,
  kind: ImageUploadKind = "general"
): ImageValidationResult {
  const formatResult = validateImageFileFormat(file);
  if (!formatResult.valid) {
    return formatResult;
  }

  const maxBytes = getMaxImageBytes(kind);
  if (file.size > maxBytes) {
    const subject =
      kind === "avatar"
        ? "Profile photo"
        : kind === "bug_screenshot"
          ? "Screenshot"
          : "Image";
    return {
      valid: false,
      error: `${subject} must be ${getMaxImageLabel(kind)} or smaller (selected ${formatFileSize(file.size)}).`,
    };
  }

  return { valid: true };
}
