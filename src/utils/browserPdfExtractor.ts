import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerConfigured = false;

function ensurePdfWorker(): void {
  if (workerConfigured) return;
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    workerConfigured = true;
  } catch {
    // Fallback if worker cannot be assigned
  }
}

export interface PdfJpegImage {
  mimeType: 'image/jpeg';
  data: string;
}

export interface PdfJpegChunk {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  images: PdfJpegImage[];
}

export interface RenderedPdfChunksResult {
  totalPages: number;
  renderedPages: number;
  chunks: PdfJpegChunk[];
}

async function extractSinglePageLines(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNum: number
): Promise<string> {
  const page = await pdf.getPage(pageNum);
  const content = await page.getTextContent();
  const items = content.items as Array<{
    str?: string;
    transform?: number[];
    hasEOL?: boolean;
  }>;

  // Group text spans onto visual rows using their vertical Y coordinate
  const rows: Array<{ y: number; parts: Array<{ x: number; text: string }> }> = [];
  for (const item of items) {
    const str = (item.str || '').replace(/\s+/g, ' ');
    if (!str.trim()) continue;
    const x = Array.isArray(item.transform) ? item.transform[4] : 0;
    const y = Array.isArray(item.transform) ? item.transform[5] : 0;

    let row = rows.find((r) => Math.abs(r.y - y) <= 3.5);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, text: str });
  }

  // Sort rows top-to-bottom (higher Y first in PDF coordinates)
  rows.sort((a, b) => b.y - a.y);

  const lines: string[] = [];
  for (const row of rows) {
    row.parts.sort((a, b) => a.x - b.x);
    let line = '';
    let prevX: number | null = null;
    for (const part of row.parts) {
      if (prevX !== null && part.x - prevX > 18 && !line.endsWith('\t') && !line.endsWith(' ')) {
        line += ' ';
      } else if (line && !line.endsWith(' ') && !part.text.startsWith(' ')) {
        line += ' ';
      }
      line += part.text;
      prevX = part.x + part.text.length * 4;
    }
    const trimmed = line.replace(/\s+/g, ' ').trim();
    if (trimmed) lines.push(trimmed);
  }

  return lines.join('\n');
}

/**
 * Extracts readable text from a text-based PDF entirely inside the browser
 * using pdfjs-dist, reading all pages in parallel for fast multi-page extraction.
 */
export async function extractPdfTextInBrowser(arrayBuffer: ArrayBuffer): Promise<string> {
  ensurePdfWorker();
  const data = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  try {
    const maxPages = Math.min(pdf.numPages, 40);
    const pageNumbers = Array.from({ length: maxPages }, (_, idx) => idx + 1);

    // Extract all pages in parallel while preserving exact 1..N page order
    const pageTexts = await Promise.all(
      pageNumbers.map((pageNum) => extractSinglePageLines(pdf, pageNum))
    );

    return pageTexts.filter(Boolean).join('\n').trim();
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Quickly inspects the page count of a PDF without rendering or extracting text.
 */
export async function inspectPdfPageCount(arrayBuffer: ArrayBuffer): Promise<number> {
  ensurePdfWorker();
  const data = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;
  try {
    return pdf.numPages;
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Rasterizes a scanned or complex-layout PDF into compressed JPEG page images
 * grouped into small chunks (e.g., 2 pages per chunk) so the server can extract
 * all chunks concurrently with Gemini Vision — cutting wait times by 2x–3x.
 */
export async function renderPdfPagesToJpegChunks(
  arrayBuffer: ArrayBuffer,
  options?: {
    pagesPerChunk?: number;
    maxPages?: number;
    maxWidth?: number;
    quality?: number;
    onPageRendered?: (done: number, total: number) => void;
  }
): Promise<RenderedPdfChunksResult> {
  ensurePdfWorker();
  const pagesPerChunk = Math.max(1, Math.min(4, options?.pagesPerChunk ?? 2));
  const maxPagesLimit = Math.max(1, Math.min(30, options?.maxPages ?? 24));
  const maxWidth = Math.max(800, Math.min(1600, options?.maxWidth ?? 1150));
  const quality = Math.max(0.55, Math.min(0.92, options?.quality ?? 0.78));

  const data = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  try {
    const totalPages = pdf.numPages;
    const renderedPages = Math.min(totalPages, maxPagesLimit);
    const renderedImages: PdfJpegImage[] = [];

    for (let pageNum = 1; pageNum <= renderedPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.0, Math.max(1.0, maxWidth / Math.max(baseViewport.width, 1)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        throw new Error('Could not initialize canvas for PDF page rendering.');
      }

      // Paint opaque white background so transparent PDFs convert cleanly to JPEG
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      }).promise;

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      renderedImages.push({ mimeType: 'image/jpeg', data: base64 });

      // Release canvas backing memory promptly on mobile/tablet devices
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
      options?.onPageRendered?.(pageNum, renderedPages);
    }

    const chunks: PdfJpegChunk[] = [];
    for (let i = 0; i < renderedImages.length; i += pagesPerChunk) {
      const slice = renderedImages.slice(i, i + pagesPerChunk);
      chunks.push({
        chunkIndex: chunks.length,
        pageStart: i + 1,
        pageEnd: i + slice.length,
        images: slice,
      });
    }

    return {
      totalPages,
      renderedPages,
      chunks,
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}
