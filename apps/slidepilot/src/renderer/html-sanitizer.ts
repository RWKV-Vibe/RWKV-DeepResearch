/**
 * Post-processor for LLM-generated slide inner HTML.
 *
 * The 13B RWKV worker writes good layout HTML but tends to hardcode hex colors
 * and oversized aspect-ratio blocks, which breaks contrast on the locked theme
 * and overflows 1280x720. This sanitizer keeps the layout while mapping every
 * hardcoded color onto the global CSS variables and clamping decorative
 * aspect-ratio shapes to a safe size.
 */

const NAMED_COLORS: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  navy: "#000080",
  teal: "#008080",
  transparent: "transparent",
};

interface RGB {
  r: number;
  g: number;
  b: number;
}

const COLOR_TOKEN_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|\b(?:white|black|gray|grey|silver|red|green|blue|yellow|orange|purple|navy|teal)\b/gi;

export function normalizeSlideHtml(html: string): string {
  let text = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*>/gi, "");

  let seenRootDiv = false;
  text = text.replace(
    /<([a-z][\w-]*)(\s[^>]*?)?\sstyle="([^"]*)"([^>]*)>/gi,
    (match, tagName: string, before = "", style: string, after = "") => {
      const isRoot = tagName.toLowerCase() === "div" && !seenRootDiv;
      if (isRoot) seenRootDiv = true;
      const normalized = normalizeStyle(style, isRoot);
      return `<${tagName}${before} style="${normalized}"${after}>`;
    },
  );

  // SVG presentation attributes with hardcoded colors.
  text = text.replace(/\b(fill|stroke)="([^"]*)"/gi, (match, attr: string, value: string) => {
    if (!hasHardcodedColor(value)) return match;
    const prop = attr.toLowerCase() === "fill" ? "background" : "border";
    return `${attr}="${classifyColor(value, prop, false)}"`;
  });

  // Oversized SVGs make slides overflow the 1280x720 canvas; clamp to a safe size.
  text = text.replace(/<svg\b[^>]*>/gi, (tag) =>
    tag
      .replace(/\b(width|height)="(\d+(?:\.\d+)?)(?:px)?"/gi, (_match, attr: string, value: string) =>
        `${attr}="${Math.min(300, Number(value))}"`)
      .replace(/\b(width|height):\s*(\d+(?:\.\d+)?)px/gi, (_match, attr: string, value: string) =>
        `${attr}:${Math.min(300, Number(value))}px`),
  );

  // RWKV sometimes forgets the root container; wrap bare fragments so autofit/QA can measure them.
  if (!/^\s*<div\b/i.test(text)) {
    text = `<div style="width:1280px;height:720px;box-sizing:border-box;padding:48px 64px;display:flex;flex-direction:column;gap:16px;overflow:hidden">${text}</div>`;
  }

  return text;
}

function normalizeStyle(style: string, isRoot: boolean): string {
  const declarations = style
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const colon = entry.indexOf(":");
      if (colon < 0) return entry;
      return `${entry.slice(0, colon).trim()}:${entry.slice(colon + 1).trim()}`;
    });

  let hadAspectRatio = false;
  const kept: string[] = [];

  for (const declaration of declarations) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const prop = declaration.slice(0, colon).trim().toLowerCase();
    let value = declaration.slice(colon + 1).trim();
    if (!value) continue;

    if (prop === "aspect-ratio") {
      hadAspectRatio = true;
      continue;
    }

    if (prop === "color" || prop === "-webkit-text-fill-color") {
      if (hasAnyColor(value)) value = classifyColor(value, "color", isRoot);
      kept.push(`${prop}:${value}`);
      continue;
    }

    if (prop === "background" || prop === "background-color" || prop === "background-image") {
      if (hasHardcodedColor(value)) {
        value = replaceColorsInValue(value, "background", isRoot);
      }
      kept.push(`${prop}:${value}`);
      continue;
    }

    if (prop === "border" || prop === "border-color" || /^border-(top|right|bottom|left)$/.test(prop) || prop === "outline") {
      if (hasHardcodedColor(value)) {
        value = value.replace(COLOR_TOKEN_RE, () => "var(--card-border)");
      }
      kept.push(`${prop}:${value}`);
      continue;
    }

    if (prop === "fill" || prop === "stroke") {
      if (hasAnyColor(value)) value = classifyColor(value, prop === "fill" ? "background" : "border", false);
      kept.push(`${prop}:${value}`);
      continue;
    }

    kept.push(`${prop}:${value}`);
  }

  if (hadAspectRatio) {
    // Replace decorative aspect-ratio blocks (e.g. 720x720 circles) with a bounded shape.
    const index = kept.findIndex((entry) => entry.startsWith("width:"));
    if (index >= 0) kept[index] = "width:min(100%,300px)";
    if (!kept.some((entry) => entry.startsWith("height:"))) kept.push("height:220px");
  }

  // Clamp oversized decorative circles (e.g. 520x520 blobs) that would push content past 720px.
  if (!isRoot) {
    const radiusEntry = kept.find((entry) => /^border-radius:/i.test(entry));
    const isCircle = Boolean(radiusEntry && /50%|9999?px|9999px/i.test(radiusEntry));
    if (isCircle) {
      const widthIndex = kept.findIndex((entry) => /^width:\s*\d+(?:\.\d+)?px$/i.test(entry));
      const heightIndex = kept.findIndex((entry) => /^height:\s*\d+(?:\.\d+)?px$/i.test(entry));
      if (widthIndex >= 0 && parseFloat(kept[widthIndex].split(":")[1]) > 320) kept[widthIndex] = "width:280px";
      if (heightIndex >= 0 && parseFloat(kept[heightIndex].split(":")[1]) > 320) kept[heightIndex] = "height:280px";
    }
  }

  if (isRoot) {
    const has = (prop: string) => kept.some((entry) => entry.toLowerCase().startsWith(`${prop}:`));
    if (!has("width")) kept.push("width:1280px");
    if (!has("height")) kept.push("height:720px");
    if (!has("box-sizing")) kept.push("box-sizing:border-box");
    if (!has("overflow")) kept.push("overflow:hidden");
  }

  return kept.join(";");
}

function replaceColorsInValue(value: string, prop: "background" | "color" | "border", isRoot: boolean): string {
  // Gradients may contain several hardcoded colors; map each token independently.
  const trimmed = value.trim();
  if (!trimmed.includes("(") || !/gradient/i.test(trimmed)) {
    return classifyColor(trimmed, prop, isRoot);
  }
  return trimmed.replace(COLOR_TOKEN_RE, (token) => classifyColor(token, prop, isRoot));
}

function hasAnyColor(value: string): boolean {
  if (value.toLowerCase().includes("var(--")) return false;
  COLOR_TOKEN_RE.lastIndex = 0;
  const matched = COLOR_TOKEN_RE.test(value);
  COLOR_TOKEN_RE.lastIndex = 0;
  return matched;
}

function hasHardcodedColor(value: string): boolean {
  const lower = value.toLowerCase();
  if (lower.includes("var(--")) return false;
  COLOR_TOKEN_RE.lastIndex = 0;
  const tokens = value.match(COLOR_TOKEN_RE);
  COLOR_TOKEN_RE.lastIndex = 0;
  if (!tokens) return false;
  // rgba(0,0,0,0.1) style shadows/overlays are theme-neutral enough; keep them.
  return tokens.some((token) => {
    const t = token.toLowerCase();
    if (t === "transparent") return false;
    if (t.startsWith("rgba") || t.startsWith("hsla")) return false;
    return true;
  });
}

function classifyColor(value: string, prop: "background" | "color" | "border", isRoot: boolean): string {
  const trimmed = value.trim();
  if (prop === "border") return "var(--card-border)";

  const rgb = parseColor(trimmed);
  if (!rgb) {
    if (/gradient/i.test(trimmed)) {
      return prop === "background" ? (isRoot ? "var(--bg)" : "var(--card-bg)") : "var(--text)";
    }
    return prop === "background" ? (isRoot ? "var(--bg)" : "var(--card-bg)") : "var(--text)";
  }

  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const saturation = max - min;
  const luminance = rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114;

  if (prop === "background") {
    if (isRoot) return "var(--bg)";
    if (saturation >= 45) return "var(--accent)";
    if (luminance > 235 || luminance < 25) return "var(--card-bg)";
    return "var(--card-bg)";
  }

  // Text/fill color
  if (saturation >= 45) return "var(--accent)";
  return "var(--text)";
}

function parseColor(value: string): RGB | null {
  let token = value.trim().toLowerCase();
  if (token === "transparent") return null;
  if (NAMED_COLORS[token]) token = NAMED_COLORS[token];

  const hex = token.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    const digits = hex[1];
    if (digits.length === 3 || digits.length === 4) {
      const r = parseInt(digits[0] + digits[0], 16);
      const g = parseInt(digits[1] + digits[1], 16);
      const b = parseInt(digits[2] + digits[2], 16);
      return { r, g, b };
    }
    if (digits.length === 6 || digits.length === 8) {
      const r = parseInt(digits.slice(0, 2), 16);
      const g = parseInt(digits.slice(2, 4), 16);
      const b = parseInt(digits.slice(4, 6), 16);
      return { r, g, b };
    }
  }

  const rgbMatch = token.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (rgbMatch) {
    return { r: Number(rgbMatch[1]), g: Number(rgbMatch[2]), b: Number(rgbMatch[3]) };
  }
  return null;
}
