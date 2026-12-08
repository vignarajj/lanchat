// pdf.js, loaded only when a PDF is opened so the main bundle stays small.
// The worker, CMaps, standard fonts, ICC profiles and image decoders are
// all served by this server under /pdfjs/ (copied there at build time by
// app/vite.config.ts), so opening a PDF never contacts another site.
// Scripting and XFA forms stay off.

import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

GlobalWorkerOptions.workerSrc = workerUrl;

const ASSETS = "/pdfjs/";

/**
 * Opens PDF bytes. With no onPassword handler, a password-protected file
 * rejects with an error named "PasswordException"; the viewer then says to
 * save the file and open it elsewhere.
 */
export function openPdf(bytes: Uint8Array): PDFDocumentLoadingTask {
  return getDocument({
    data: bytes,
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    // Standard fonts come from the device; only Symbol and ZapfDingbats
    // are fetched from /pdfjs/standard_fonts/.
    useSystemFonts: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
    enableXfa: false,
    stopAtErrors: false,
  });
}
