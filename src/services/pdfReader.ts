import { PdfTextFragment, groupPdfFragmentsIntoLines } from '../domain/pdfStatementImport';

export const MAX_PDF_PAGES = 50;

export interface ExtractedPdfContent {
  lines: string[];
  pageCount: number;
  totalTextLength: number;
  truncatedPages: boolean;
}

/**
 * Extracts text lines from a digital PDF purely in the browser using pdfjs-dist.
 * Lazy-loaded so the PDF engine is only fetched when the user imports a PDF file.
 */
export async function extractLinesFromPdfBuffer(buffer: ArrayBuffer): Promise<ExtractedPdfContent> {
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  try {
    const pagesToRead = Math.min(pdf.numPages, MAX_PDF_PAGES);
    const allLines: string[] = [];
    let totalTextLength = 0;

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const fragments: PdfTextFragment[] = [];

      for (const item of textContent.items) {
        if ('str' in item && typeof item.str === 'string') {
          const transform = 'transform' in item && Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
          const x = Number(transform[4] ?? 0);
          const y = Number(transform[5] ?? 0);
          if (item.str.trim().length > 0) {
            fragments.push({ str: item.str, x, y });
          }
        }
      }

      const pageLines = groupPdfFragmentsIntoLines(fragments);
      for (const line of pageLines) {
        allLines.push(line);
        totalTextLength += line.length;
      }
      page.cleanup();
    }

    return {
      lines: allLines,
      pageCount: pdf.numPages,
      totalTextLength,
      truncatedPages: pdf.numPages > MAX_PDF_PAGES,
    };
  } finally {
    await loadingTask.destroy();
  }
}
