/**
 * SSR-safe HTML sanitization and URL validation helpers.
 * Zero DOM dependencies so this module can run in Next.js Server Components and Node tests.
 */

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "code",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "hr",
  "a",
]);

const VOID_TAGS = new Set(["br", "hr"]);

const STRIP_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "template",
  "noscript",
  "textarea",
  "title",
]);

const TAG_TOKEN_RE =
  /<!--[\s\S]*?-->|<\/?\s*([a-zA-Z0-9-]+)((?:\s+(?:"[^"]*"|'[^']*'|[^<>"'])*)?)\s*\/?>/g;
const ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);?/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&colon;/gi, ":")
    .replace(/&newline;/gi, "\n")
    .replace(/&tab;/gi, "\t")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeText(value: string): string {
  return value
    .replace(/&(?!#?\w+;)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export interface SafeUrlOptions {
  allowRelative?: boolean;
  allowMailto?: boolean;
}

/**
 * Validates that a URL uses an allowed scheme (`http://`, `https://`, optional
 * `mailto:`, or optional single-slash relative path rejecting `//` and `/\`).
 */
export function safeExternalUrl(
  url: string | null | undefined,
  options: SafeUrlOptions = {}
): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  const decoded = decodeBasicEntities(trimmed);
  // Strip ASCII control characters & whitespace before scheme checks
  const compact = decoded.replace(/[\u0000-\u0020\u007f]+/g, "");
  if (!compact) return null;

  if (options.allowRelative && trimmed.startsWith("/")) {
    // Reject protocol-relative ("//evil.com") and backslash-relative ("/\evil.com") URLs
    if (/^\/[\\/]/.test(trimmed)) return null;
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
    return trimmed;
  }

  const lowerCompact = compact.toLowerCase();
  if (options.allowMailto && lowerCompact.startsWith("mailto:")) {
    if (/[\u0000-\u001f\u007f"<>]/.test(decoded)) return null;
    return trimmed;
  }

  if (!lowerCompact.startsWith("http://") && !lowerCompact.startsWith("https://")) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Strictly allowlists safe rich-text HTML tags and attributes for event descriptions.
 * Strips disallowed tags, event handlers (`on*`), `style`, and unsafe URL schemes.
 * Forces `rel="noopener noreferrer"` on all `<a>` tags.
 */
export function sanitizeRichHtml(html: string | null | undefined): string {
  if (typeof html !== "string" || !html) return "";

  let output = "";
  let lastIndex = 0;
  let stripDepth = 0;
  let currentStripTag = "";

  TAG_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TAG_TOKEN_RE.exec(html)) !== null) {
    const rawToken = match[0];
    const start = match.index;

    if (stripDepth === 0 && start > lastIndex) {
      output += escapeText(html.slice(lastIndex, start));
    }
    lastIndex = start + rawToken.length;

    // Strip HTML comments
    if (rawToken.startsWith("<!--")) {
      continue;
    }

    const rawTagName = match[1]?.toLowerCase() ?? "";
    const attrString = match[2] ?? "";
    const isClosing = /^<\s*\//.test(rawToken);
    const isSelfClosing = /\/\s*>$/.test(rawToken);

    if (stripDepth > 0) {
      if (rawTagName === currentStripTag) {
        if (isClosing) {
          stripDepth -= 1;
          if (stripDepth === 0) currentStripTag = "";
        } else if (!isSelfClosing) {
          stripDepth += 1;
        }
      }
      continue;
    }

    if (STRIP_CONTENT_TAGS.has(rawTagName)) {
      if (!isClosing && !isSelfClosing) {
        stripDepth = 1;
        currentStripTag = rawTagName;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(rawTagName)) {
      continue;
    }

    if (isClosing) {
      if (!VOID_TAGS.has(rawTagName)) {
        output += `</${rawTagName}>`;
      }
      continue;
    }

    if (VOID_TAGS.has(rawTagName)) {
      output += `<${rawTagName} />`;
      continue;
    }

    if (rawTagName === "a") {
      let safeHref: string | null = null;
      let target: string | null = null;

      ATTR_RE.lastIndex = 0;
      let attrMatch: RegExpExecArray | null;
      while ((attrMatch = ATTR_RE.exec(attrString)) !== null) {
        const attrName = attrMatch[1].toLowerCase();
        const attrVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "";
        if (attrName.startsWith("on")) continue;
        if (attrName === "href") {
          safeHref = safeExternalUrl(attrVal, { allowMailto: true });
        } else if (attrName === "target" && attrVal.toLowerCase() === "_blank") {
          target = "_blank";
        }
      }

      const attrs: string[] = [];
      if (safeHref) {
        attrs.push(`href="${escapeAttr(safeHref)}"`);
      }
      if (target) {
        attrs.push(`target="_blank"`);
      }
      attrs.push(`rel="noopener noreferrer"`);
      output += `<a ${attrs.join(" ")}>`;
      continue;
    }

    output += `<${rawTagName}>`;
  }

  if (stripDepth === 0 && lastIndex < html.length) {
    output += escapeText(html.slice(lastIndex));
  }

  return output;
}

/**
 * Normalizes a safe internal navigation path (must start with single `/`,
 * rejecting protocol-relative `//` and backslash-relative `/\`).
 */
export function isSafeInternalPath(path: string | null | undefined): path is string {
  if (typeof path !== "string") return false;
  return path.startsWith("/") && !/^\/[\\/]/.test(path) && !/[\u0000-\u001f\u007f]/.test(path);
}
