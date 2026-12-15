// Markdown to PDF with Cloudflare Browser Run (a real Chrome that prints the page).
// The text in the PDF is real, selectable text, and pages break like a printed web page.

import puppeteer from '@cloudflare/puppeteer';
import { toStandaloneHtml } from './render.js';

export class BrowserLimitError extends Error {}

export async function toPdf(env, markdown, title) {
  if (!env.BROWSER) throw new Error('Browser Run binding (BROWSER) is not configured');

  let browser;
  try {
    browser = await puppeteer.launch(env.BROWSER);
  } catch (err) {
    const msg = String(err && err.message || err);
    if (/429|limit|exceeded/i.test(msg)) throw new BrowserLimitError(msg);
    throw err;
  }

  try {
    const page = await browser.newPage();
    // The document is the uploader's own content: never run scripts from it.
    await page.setJavaScriptEnabled(false);
    await page.setContent(toStandaloneHtml(markdown, title, { print: true }), {
      waitUntil: 'networkidle0',
      timeout: 30000,
    });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;font:9px -apple-system,Segoe UI,Arial,sans-serif;color:#8c959f;text-align:center;">' +
        '<span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
    return pdf;
  } finally {
    await browser.close().catch(() => {});
  }
}
