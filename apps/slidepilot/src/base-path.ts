/**
 * Base path helpers.
 *
 * The standalone server mounts everything under SLIDEPILOT_BASE_PATH (default
 * "/ppt"), and the Next.js app proxies /ppt/* to this server. Every URL handed
 * to the browser must therefore include the prefix so the UI also works when
 * it is opened through the main app on port 3000.
 */

export function normalizeBasePath(value: string | undefined): string {
  const trimmed = (value ?? "/ppt").trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export const BASE_PATH = normalizeBasePath(process.env.SLIDEPILOT_BASE_PATH);

export function withBase(path: string): string {
  if (!path.startsWith("/")) return `${BASE_PATH}/${path}`;
  return `${BASE_PATH}${path}`;
}

export function runAssetUrl(runId: string, ...parts: string[]): string {
  return withBase(`/runs/${encodeURIComponent(runId)}/${parts.map((part) => encodeURIComponent(part)).join("/")}`);
}
