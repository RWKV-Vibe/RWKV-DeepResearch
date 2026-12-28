import { describe, expect, it } from "vitest";
import { normalizeSlideHtml } from "../src/renderer/html-sanitizer.js";

describe("slide html sanitizer", () => {
  it("maps hardcoded colors to theme variables and adds root defaults", () => {
    const html = '<div style="display:flex;height:720px;padding:48px 64px;background:#f8fafc;color:#666">'
      + '<p style="color:#4a5568;background:#3b82f6">hello</p></div>';
    const out = normalizeSlideHtml(html);
    expect(out).toContain("background:var(--bg)");
    expect(out).toContain("color:var(--text)");
    expect(out).toContain("background:var(--accent)");
    expect(out).toContain("width:1280px");
    expect(out).not.toMatch(/#f8fafc|#4a5568|#3b82f6/i);
  });

  it("clamps oversized aspect-ratio and circular blocks and svg sizes", () => {
    const html = '<div style="display:flex">'
      + '<div style="width:720px;aspect-ratio:1/1;border-radius:50%">x</div>'
      + '<div style="width:520px;height:520px;border-radius:50%;background:#22d3ee">y</div>'
      + '<svg width="520" height="520" viewBox="0 0 520 520"><circle cx="1" cy="1" r="1" fill="#ffffff"/></svg>'
      + "</div>";
    const out = normalizeSlideHtml(html);
    expect(out).not.toContain("aspect-ratio");
    expect(out).toContain("width:min(100%,300px)");
    expect(out).toContain("height:220px");
    expect(out).toContain("width:280px;height:280px");
    expect(out).toContain('width="300" height="300"');
    expect(out).toContain('fill="var(--card-bg)"');
  });

  it("wraps bare fragments without a root container", () => {
    const out = normalizeSlideHtml("<h1>Title</h1><p>Body</p>");
    expect(out.startsWith('<div style="width:1280px;height:720px')).toBe(true);
    expect(out).toContain("<h1>Title</h1>");
  });
});
