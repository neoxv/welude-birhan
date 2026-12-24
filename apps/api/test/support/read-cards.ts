import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const POINTS_PER_MM = 72 / 25.4;

/** RGBA, row by row. */
export interface Picture {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

/**
 * Draws each page as a printer would, at so many dots per inch, with a program that has nothing to do
 * with the one that made it: PDFium, which also draws PDF files in Chrome.
 */
async function draw(file: Uint8Array, dotsPerInch: number) {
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
      pages.push({
        width: originalWidth / POINTS_PER_MM,
        height: originalHeight / POINTS_PER_MM,
        text: page.getText().replace(/\s+/g, ' '),
        picture: { data: new Uint8ClampedArray(data), width, height } satisfies Picture,
      });
    }
    document.destroy();
    return pages;
  } finally {
    pdfium.destroy();
  }
}

/**
 * Reads the pages with ZXing, the decoder of the scanner page. Places and sizes are in millimetres.
 */
export async function readCards(file: Uint8Array, dotsPerInch = 200) {
  const require = createRequire(import.meta.url);
  const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
  const mm = (dots: number) => (dots / dotsPerInch) * 25.4;
  return Promise.all(
    (await draw(file, dotsPerInch)).map(async ({ picture, ...page }) => {
      const found = await readBarcodes(picture as Parameters<typeof readBarcodes>[0], {
        formats: ['QRCode'],
        maxNumberOfSymbols: 20,
      });
      const codes = found
        .map(({ text, position: { topLeft, topRight } }) => ({
          text,
          left: mm(topLeft.x),
          top: mm(topLeft.y),
          width: mm(topRight.x - topLeft.x),
        }))
        // As the cards are laid out: row by row.
        .sort((a, b) => Math.round((a.top - b.top) / 10) || a.left - b.left);
      return { ...page, codes };
    }),
  );
}

/** What a camera sees of the first card in a file. */
export async function pictureOfCard(file: Uint8Array, dotsPerInch = 120): Promise<Picture> {
  const [page] = await draw(file, dotsPerInch);
  const { data, width: pageWidth } = page!.picture;
  // The first card on an A4 page with two in a row and five rows.
  const dots = (mm: number) => Math.round((mm / 25.4) * dotsPerInch);
  const [left, top, width, height] = [dots(19.4), dots(13.5), dots(85.6), dots(54)];
  const card = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const start = ((top + row) * pageWidth + left) * 4;
    card.set(data.subarray(start, start + width * 4), row * width * 4);
  }
  return { data: card, width, height };
}
