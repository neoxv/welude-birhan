import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const POINTS_PER_MM = 72 / 25.4;

/**
 * Draws each page as a printer would, at so many dots per inch, and reads what is on it with
 * programs that have nothing to do with those that made it: PDFium, which also draws PDF files in
 * Chrome, and ZXing, the decoder of the scanner page. Places and sizes are in millimetres.
 */
export async function readCards(file: Uint8Array, dotsPerInch = 200) {
  const require = createRequire(import.meta.url);
  const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
  const pdfium = await PDFiumLibrary.init();
  try {
    const document = await pdfium.loadDocument(file);
    const pages = [];
    for (const page of document.pages()) {
      const { width, height, data } = await page.render({
        scale: dotsPerInch / 72,
        colorSpace: 'RGBA',
      });
      const { originalWidth, originalHeight } = page.getOriginalSize();
      const image = { data: new Uint8ClampedArray(data), width, height };
      const found = await readBarcodes(image as Parameters<typeof readBarcodes>[0], {
        formats: ['QRCode'],
        maxNumberOfSymbols: 20,
      });
      const mm = (dots: number) => (dots / dotsPerInch) * 25.4;
      const codes = found
        .map(({ text, position: { topLeft, topRight } }) => ({
          text,
          left: mm(topLeft.x),
          top: mm(topLeft.y),
          width: mm(topRight.x - topLeft.x),
        }))
        // As the cards are laid out: row by row.
        .sort((a, b) => Math.round((a.top - b.top) / 10) || a.left - b.left);
      pages.push({
        width: originalWidth / POINTS_PER_MM,
        height: originalHeight / POINTS_PER_MM,
        text: page.getText().replace(/\s+/g, ' '),
        codes,
      });
    }
    document.destroy();
    return pages;
  } finally {
    pdfium.destroy();
  }
}
