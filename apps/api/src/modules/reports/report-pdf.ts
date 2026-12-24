import { FONT, LOGO, makePdf, mm, type PdfDocument } from '../../platform/pdf.ts';
import type { Cell, Sheet } from './report-content.ts';

const INK = '#1c251a';
const INK_SOFT = '#536050';
const GREEN = '#24591a';
const HEADING_GROUND = '#e7efe9';
const LINE = '#c9d2c6';

const A4 = { short: 210, long: 297 };
const MARGIN = 12;
const FOOTER = 10;
const TEXT = 8.5;
const LINE_HEIGHT = 12;
/** Above and below the text of a row, and beside that of a cell. */
const PADDING = { y: 2.5, x: 3 };

/** Something to draw on a page, from its top. */
interface Block {
  height: number;
  draw: (top: number) => void;
}

/**
 * An A4 file. A table goes on over as many pages as it needs, with its headings on each. Stops if
 * `signal` is aborted, and throws its reason.
 */
export function makeReportPdf(sheet: Sheet, madeAt: string, signal: AbortSignal): Promise<Buffer> {
  const { title, about, tables, nobody, t } = sheet;
  const widest = Math.max(
    ...tables.map(({ columns }) => columns.reduce((sum, { width }) => sum + width, 0)),
  );
  const layout = widest > A4.short - 2 * MARGIN ? 'landscape' : 'portrait';
  const page = {
    width: mm(layout === 'landscape' ? A4.long : A4.short),
    height: mm(layout === 'landscape' ? A4.short : A4.long),
  };
  const left = mm(MARGIN);
  const width = page.width - 2 * left;
  const bottom = page.height - mm(MARGIN + FOOTER);

  return makePdf({ title, createdAt: sheet.madeAt, layout, signal }, async (doc, rest) => {
    const pen = new Pen(doc);
    const pages: Block[][] = [[]];
    let used = mm(MARGIN);
    const breakPage = () => {
      pages.push([]);
      used = mm(MARGIN);
    };
    const place = (block: Block) => {
      pages.at(-1)!.push(block);
      used += block.height;
    };

    place(
      titleBlock(pen, {
        title,
        school: `${t('app:school', {})} ${t('app:sundaySchool', {})}`,
        left,
        width,
      }),
    );
    for (const [name, value] of about) {
      const lines = pen.wrap(String(value ?? ''), width - mm(55), FONT.regular);
      place({
        height: lines.length * LINE_HEIGHT,
        draw: (top) => {
          pen.write(name, left, top, { color: INK_SOFT });
          lines.forEach((line, index) => pen.write(line, left + mm(55), top + index * LINE_HEIGHT));
        },
      });
    }
    const gap = (height: number) => place({ height, draw: () => undefined });
    gap(10);

    for (const { title: heading, columns, rows, total } of tables) {
      const natural = columns.reduce((sum, column) => sum + column.width, 0);
      let at = left;
      const places = columns.map((column) => {
        const from = at;
        const wide = (column.width / natural) * width;
        at += wide;
        return { from: from + PADDING.x, width: wide - 2 * PADDING.x };
      });
      // A heading stands over its numbers, at the right.
      const isNumeric = columns.map((_, index) =>
        rows.some((row) => typeof row[index] === 'number'),
      );
      const rowOf = (cells: Cell[], look: 'heading' | 'total' | 'row'): Block => {
        const font = look === 'row' ? FONT.regular : FONT.bold;
        const wrapped = cells.map((cell, index) =>
          pen.wrap(cell === null ? '' : String(cell), places[index]!.width, font),
        );
        const lines = Math.max(...wrapped.map((cell) => cell.length));
        const height = lines * LINE_HEIGHT + 2 * PADDING.y;
        const color = look === 'heading' ? GREEN : INK;
        const draw = (top: number) => {
          if (look === 'heading') doc.rect(left, top, width, height).fill(HEADING_GROUND);
          pen.line(left, top + height, width, look === 'heading' ? GREEN : LINE);
          wrapped.forEach((cell, index) => {
            const { from, width: right } = places[index]!;
            cell.forEach((line, number) =>
              pen.write(line, from, top + PADDING.y + number * LINE_HEIGHT, {
                ...{ font, color, ...(isNumeric[index] && { right }) },
              }),
            );
          });
        };
        return { height, draw };
      };
      const headings = rowOf(
        columns.map(({ label }, index) => (index === 0 && heading ? heading : label)),
        'heading',
      );

      const blocks: Block[] = [];
      for (const [index, row] of rows.entries()) {
        blocks.push(rowOf(row, 'row'));
        // Measuring keeps the processor busy, as drawing does.
        if (index % 50 === 49) await rest();
      }
      if (rows.length === 0) blocks.push(rowOf([nobody], 'row'));
      if (total) blocks.push(rowOf(total, 'total'));

      // A table that fits on a page is not torn apart.
      const whole = blocks.reduce((sum, block) => sum + block.height, headings.height);
      const fits = whole <= bottom - mm(MARGIN);
      if (used + (fits ? whole : headings.height + blocks[0]!.height) > bottom) breakPage();
      place(headings);
      for (const block of blocks) {
        if (used + block.height > bottom) {
          breakPage();
          place(headings);
        }
        place(block);
      }
      gap(16);
    }

    for (const [index, blocks] of pages.entries()) {
      doc.addPage();
      let top = mm(MARGIN);
      for (const block of blocks) {
        block.draw(top);
        top += block.height;
      }
      const footer = page.height - mm(MARGIN) - LINE_HEIGHT;
      const number = t('reports:file.page', { page: index + 1, pages: pages.length });
      pen.write(`${title} · ${madeAt}`, left, footer, { color: INK_SOFT });
      pen.write(number, left, footer, { color: INK_SOFT, right: width });
      await rest();
    }
  });
}

function titleBlock(
  pen: Pen,
  { title, school, left, width }: { title: string; school: string; left: number; width: number },
): Block {
  const logo = mm(14);
  return {
    height: logo + 12,
    draw: (top) => {
      pen.doc.image(LOGO, left, top, { width: logo });
      const beside = left + logo + mm(4);
      pen.write(school, beside, top + 2, { color: INK_SOFT });
      pen.write(title, beside, top + 15, { font: FONT.bold, size: 15, color: GREEN });
      pen.line(left, top + logo + 6, width, LINE);
    },
  };
}

interface Style {
  font?: string;
  size?: number;
  color?: string;
  /** Ends the text this far to the right of where it would begin. */
  right?: number;
}

/** Measures and writes single lines. The names in a school repeat, so it measures each word once. */
class Pen {
  readonly doc: PdfDocument;
  readonly #widths = new Map<string, number>();
  readonly #letters = new Intl.Segmenter('en', { granularity: 'grapheme' });

  constructor(doc: PdfDocument) {
    this.doc = doc;
  }

  widthOf(text: string, font: string, size = TEXT): number {
    const key = `${font}\n${text}`;
    let width = this.#widths.get(key);
    if (width === undefined) {
      width = this.doc.font(font).fontSize(100).widthOfString(text) / 100;
      this.#widths.set(key, width);
    }
    return width * size;
  }

  /** The lines of a text that has to fit this width. Only a word that is too long is cut. */
  wrap(text: string, width: number, font: string): string[] {
    const space = this.widthOf(' ', font);
    const lines: string[] = [];
    let line = '';
    let used = 0;
    for (const word of text.split(' ').flatMap((one) => this.#cut(one, width, font))) {
      const wide = this.widthOf(word, font);
      if (line && used + space + wide > width) {
        lines.push(line);
        line = '';
      }
      used = line ? used + space + wide : wide;
      line = line ? `${line} ${word}` : word;
    }
    return [...lines, line];
  }

  #cut(word: string, width: number, font: string): string[] {
    if (this.widthOf(word, font) <= width) return [word];
    const parts = [''];
    for (const { segment } of this.#letters.segment(word)) {
      const longer = parts.at(-1)! + segment;
      if (this.widthOf(longer, font) <= width) parts[parts.length - 1] = longer;
      else parts.push(segment);
    }
    return parts;
  }

  line(left: number, top: number, width: number, color: string): void {
    this.doc.lineWidth(0.5).moveTo(left, top);
    this.doc.lineTo(left + width, top).stroke(color);
  }

  write(
    text: string,
    left: number,
    top: number,
    { font = FONT.regular, size = TEXT, color = INK, right }: Style = {},
  ): void {
    if (text === '') return;
    const from = right === undefined ? left : left + right - this.widthOf(text, font, size);
    this.doc.font(font).fontSize(size).fillColor(color);
    this.doc.text(text, from, top, { lineBreak: false });
  }
}
