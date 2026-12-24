import { once } from 'node:events';
import { accessSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

/** A file that is delivered with the API. Without it, the API does not start. */
function fileAt(path: string): string {
  const file = fileURLToPath(new URL(path, import.meta.url));
  accessSync(file);
  return file;
}

/** The school's logo, 640 x 640 pixels. Sharp enough for print up to about 50 mm. */
export const LOGO = fileAt('../../../../packages/shared/assets/logo.jpg');

/**
 * Noto Sans Ethiopic, for `doc.font(...)`. Unlike the font files of the web application, these have
 * the English letters and digits as well, so one font does for both languages.
 */
export const FONT = {
  regular: fileAt('../../assets/fonts/NotoSansEthiopic-Regular.ttf'),
  bold: fileAt('../../assets/fonts/NotoSansEthiopic-Bold.ttf'),
};

/** A PDF is measured in points. */
export const mm = (millimetres: number): number => (millimetres / 25.4) * 72;

export type PdfDocument = PDFKit.PDFDocument;

interface About {
  title: string;
  createdAt: Date;
  layout?: 'portrait' | 'landscape';
  /** Once it is aborted, `rest` throws its reason, so that no more pages are drawn. */
  signal?: AbortSignal;
}

/**
 * Makes an A4 document and gives the whole file. Add each page in `write`, with `doc.addPage()`, and
 * wait for `rest()` after it: drawing keeps the processor busy, and other requests, such as a scan
 * at the door, are answered in between.
 */
export async function makePdf(
  { title, createdAt, layout = 'portrait', signal }: About,
  write: (doc: PdfDocument, rest: () => Promise<void>) => Promise<void>,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout,
    // Text is placed by hand. A margin would start a new page by itself.
    margin: 0,
    autoFirstPage: false,
    font: FONT.regular,
    info: { Title: title, CreationDate: createdAt },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const ended = once(doc, 'end');
  await write(doc, async () => {
    await new Promise((resolve) => setImmediate(resolve));
    signal?.throwIfAborted();
  });
  doc.end();
  await ended;
  return Buffer.concat(parts);
}
