/**
 * Client-side Canvas image compression and pre-upload preparation.
 * Enforces the shared upload policy from `@/lib/uploadPolicy` so invalid or
 * oversized payloads are rejected cleanly before hitting the network.
 */
import {
  formatFileSize,
  getMaxImageBytes,
  getMaxImageLabel,
  validateImageFile,
  validateImageFileFormat,
  type ImageUploadKind,
} from "@/lib/uploadPolicy";

export type PreferredImageMime = "image/webp" | "image/jpeg";

export interface PrepareImageOptions {
  kind: ImageUploadKind;
  maxDimension?: number;
  alwaysCompress?: boolean;
  preferredMimeTypes?: PreferredImageMime[];
}

export type PrepareImageResult = { file: File } | { error: string };

const QUALITY_STEPS = [0.82, 0.7, 0.58, 0.45] as const;

function mimeToExt(mime: PreferredImageMime): string {
  return mime === "image/webp" ? ".webp" : ".jpg";
}

function replaceExtension(name: string, ext: string): string {
  const baseName = (name || "image").replace(/\.[^.]+$/, "") || "image";
  return `${baseName}${ext}`;
}

function loadImageElement(file: File): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

function renderToBlob(
  img: HTMLImageElement,
  width: number,
  height: number,
  mime: PreferredImageMime,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      resolve(null);
      return;
    }
    if (mime === "image/jpeg") {
      // Fill white so transparent PNG/WebP images don't get black backgrounds in JPEG.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.type !== mime) {
          resolve(null);
          return;
        }
        resolve(blob);
      },
      mime,
      quality
    );
  });
}

export async function prepareImageForUpload(
  file: File,
  options: PrepareImageOptions
): Promise<PrepareImageResult> {
  const formatCheck = validateImageFileFormat(file);
  if (!formatCheck.valid) {
    return { error: formatCheck.error };
  }

  const maxBytes = getMaxImageBytes(options.kind);
  const alwaysCompress = Boolean(options.alwaysCompress);

  // Preserve original PNG transparency/sharpness when already within size limit and compression isn't forced.
  if (!alwaysCompress && file.size <= maxBytes) {
    return { file };
  }

  const img = await loadImageElement(file);
  if (!img) {
    return { error: "Selected file is not a valid readable image." };
  }

  const maxDimension =
    options.maxDimension ?? (options.kind === "avatar" ? 512 : 1280);
  const preferredMimeTypes: PreferredImageMime[] = options.preferredMimeTypes?.length
    ? options.preferredMimeTypes
    : options.kind === "avatar"
      ? ["image/webp", "image/jpeg"]
      : ["image/jpeg"];

  let baseWidth = img.naturalWidth || img.width;
  let baseHeight = img.naturalHeight || img.height;
  if (baseWidth > maxDimension || baseHeight > maxDimension) {
    if (baseWidth >= baseHeight) {
      baseHeight = Math.round((baseHeight * maxDimension) / baseWidth);
      baseWidth = maxDimension;
    } else {
      baseWidth = Math.round((baseWidth * maxDimension) / baseHeight);
      baseHeight = maxDimension;
    }
  }

  const scalePasses = [1, 0.7] as const;
  let bestBlob: { blob: Blob; mime: PreferredImageMime } | null = null;

  for (const scale of scalePasses) {
    const w = Math.max(1, Math.round(baseWidth * scale));
    const h = Math.max(1, Math.round(baseHeight * scale));

    for (const mime of preferredMimeTypes) {
      for (const quality of QUALITY_STEPS) {
        const blob = await renderToBlob(img, w, h, mime, quality);
        if (!blob) continue;

        if (!bestBlob || blob.size < bestBlob.blob.size) {
          bestBlob = { blob, mime };
        }
        if (blob.size <= maxBytes) {
          // Return immediately on first pass that stays under the policy byte cap.
          if (file.size <= maxBytes && file.size <= blob.size) {
            return { file };
          }
          const candidate = new File(
            [blob],
            replaceExtension(file.name, mimeToExt(mime)),
            { type: mime }
          );
          const finalCheck = validateImageFile(candidate, options.kind);
          return finalCheck.valid ? { file: candidate } : { error: finalCheck.error };
        }
      }
    }
  }

  // If no compressed candidate fit under the cap, check if original did.
  if (file.size <= maxBytes) {
    if (bestBlob && bestBlob.blob.size < file.size) {
      const candidate = new File(
        [bestBlob.blob],
        replaceExtension(file.name, mimeToExt(bestBlob.mime)),
        { type: bestBlob.mime }
      );
      const finalCheck = validateImageFile(candidate, options.kind);
      return finalCheck.valid ? { file: candidate } : { error: finalCheck.error };
    }
    return { file };
  }

  const subject = options.kind === "avatar" ? "Profile photo" : "Image";
  const measured = bestBlob ? bestBlob.blob.size : file.size;
  return {
    error: `${subject} could not be compressed under ${getMaxImageLabel(options.kind)} (${formatFileSize(measured)}). Please choose a smaller image.`,
  };
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image preview."));
      }
    };
    reader.onerror = () => reject(new Error("Could not read image preview."));
    reader.readAsDataURL(file);
  });
}

export async function compressImageFile(
  file: File,
  maxDimension = 1280,
  quality = 0.78
): Promise<File> {
  const formatCheck = validateImageFileFormat(file);
  if (!formatCheck.valid) {
    return file;
  }

  const img = await loadImageElement(file);
  if (!img) {
    return file;
  }

  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const blob = await renderToBlob(img, width, height, "image/jpeg", quality);
  if (!blob || blob.size >= file.size) {
    return file;
  }
  return new File([blob], replaceExtension(file.name, ".jpg"), {
    type: "image/jpeg",
  });
}
