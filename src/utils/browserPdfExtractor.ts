import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerConfigured = false;

function ensurePdfWorker(): void {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  workerConfigured = true;
}

interface PdfTextItem {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

/**
 * Extracts structured line-by-line text from a PDF ArrayBuffer directly in the browser
 * using pdfjs-dist, preserving line breaks and table-column spacing.
 */
export async function extractPdfTextInBrowser(
  arrayBuffer: ArrayBuffer
): Promise<string> {
  ensurePdfWorker();
  const data = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  const maxPages = Math.min(pdf.numPages, 60);

  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items = content.items as PdfTextItem[];

    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;
    let lastX: number | null = null;

    for (const item of items) {
      const str = typeof item.str === 'string' ? item.str : '';
      const tx = Array.isArray(item.transform) ? item.transform : null;
      const x = tx ? tx[4] : null;
      const y = tx ? tx[5] : null;

      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
        }
        currentLine = str;
      } else if (currentLine && str) {
        // Large horizontal gap suggests a table column boundary -> insert tab
        const gap = lastX !== null && x !== null ? x - lastX : 0;
        const sep = gap > 38 ? '\t' : currentLine.endsWith(' ') || str.startsWith(' ') ? '' : ' ';
        currentLine += sep + str;
      } else {
        currentLine += str;
      }

      if (item.hasEOL) {
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
        }
        currentLine = '';
        lastY = null;
        lastX = null;
      } else {
        if (y !== null) lastY = y;
        if (x !== null) lastX = x + str.length * 4;
      }
    }

    if (currentLine.trim()) {
      lines.push(currentLine.trim());
    }
    if (lines.length > 0) {
      pageTexts.push(lines.join('\n'));
    }
  }

  return pageTexts.join('\n\n').trim();
}
