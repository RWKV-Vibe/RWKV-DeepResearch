/**
 * Layout auto-fit.
 *
 * RWKV/DeepSeek occasionally produce a slide whose content is a few dozen pixels
 * taller than 1280x720. Instead of relying on another slow LLM round trip, we
 * measure the rendered content with Playwright and apply a small CSS zoom to the
 * slide root so everything fits inside the canvas.
 */

import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";

export interface AutofitResult {
  pageIndex: number;
  scale: number;
  maxBottom: number;
  maxRight: number;
}

const MIN_SCALE = 0.62;

export async function autofitSlides(pagePaths: string[]): Promise<AutofitResult[]> {
  const results: AutofitResult[] = [];
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });

    for (let index = 0; index < pagePaths.length; index++) {
      const htmlPath = pagePaths[index];
      const page = await context.newPage();
      try {
        await page.goto(`file://${htmlPath}`, { waitUntil: "load" });
        const info = await page.evaluate(() => {
          const root = document.body.firstElementChild as HTMLElement | null;
          if (!root) return { maxBottom: 0, maxRight: 0 };
          const footer=document.querySelector('[data-references]')?.getBoundingClientRect();
          const contentLimit=footer?footer.top-14:720;
          let maxBottom = 0;
          let maxRight = 0;
          const nodes = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
          for (const element of nodes) {
            const style = window.getComputedStyle(element);
            if (style.display === "none" || style.visibility === "hidden") continue;
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
            const content=element!==root&&(!element.children.length||element.matches('h1,h2,p,li,img'));
            maxBottom = Math.max(maxBottom, rect.bottom*(content?720/contentLimit:1));
            maxRight = Math.max(maxRight, rect.right);
          }
          return { maxBottom, maxRight };
        });

        const rawScale = Math.min(1, 720 / Math.max(1, info.maxBottom), 1280 / Math.max(1, info.maxRight));
        const scale = rawScale < 0.999 ? Math.max(MIN_SCALE, Math.floor(rawScale * 1000) / 1000) : 1;

        if (scale < 1) {
          const html = readFileSync(htmlPath, "utf-8");
          writeFileSync(htmlPath, applyZoom(html, scale), "utf-8");
        }
        results.push({ pageIndex: index + 1, scale, maxBottom: info.maxBottom, maxRight: info.maxRight });
      } finally {
        await page.close().catch(() => {});
      }
    }
  } catch {
    // If Chromium is unavailable, leave slides untouched and let QA report it.
  } finally {
    await browser?.close().catch(() => {});
  }

  return results;
}

function applyZoom(html: string, scale: number): string {
  const zoom = `zoom:${scale};`;
  const firstDiv = html.search(/<div\b/i);
  if (firstDiv < 0) return html;
  const head = html.slice(0, firstDiv);
  const rest = html.slice(firstDiv);
  const tagMatch = rest.match(/^<div\b[^>]*>/i);
  if (!tagMatch) return html;
  let tag = tagMatch[0];
  if (/\sstyle="/i.test(tag)) {
    tag = tag.replace(/\sstyle="([^"]*)"/i, (_match, style: string) => {
      if (/zoom\s*:/i.test(style)) return ` style="${style}"`;
      const separator = style.trimEnd().endsWith(";") ? "" : ";";
      return ` style="${style}${separator}${zoom}"`;
    });
  } else {
    tag = tag.replace(/>$/, ` style="${zoom}">`);
  }
  return head + tag + rest.slice(tagMatch[0].length);
}
