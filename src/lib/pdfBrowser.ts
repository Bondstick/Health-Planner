// Loads pdf.js only when someone picks a PDF, so the app's first load stays small.
import { readPdf, type PdfContent } from "./pdfImport";

export async function readPdfFile(file: File): Promise<PdfContent> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return readPdf(new Uint8Array(await file.arrayBuffer()), pdfjs);
}
