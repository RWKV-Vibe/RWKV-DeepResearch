import type { NextApiResponse } from 'next';
import { chromium } from 'playwright';

export async function sendReportPdf(res: NextApiResponse, html: string) {
  const browser = await chromium.launch({ channel: 'chromium-headless-shell' });
  try {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      offline: true,
    });
    await page.route('**/*', (route) => route.abort());
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({
      format: 'A4',
      tagged: true,
      outline: true,
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;text-align:right;margin-right:17mm;color:#587084;font-size:9px"><span class="pageNumber"></span>　/　<span class="totalPages"></span></div>',
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="report.pdf"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  } finally {
    await browser.close();
  }
}
