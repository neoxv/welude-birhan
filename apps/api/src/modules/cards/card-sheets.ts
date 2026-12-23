import type { ReadText } from '@wbssms/shared/calendar';
import QRCode from 'qrcode';
import { FONT, LOGO, makePdf, mm, type PdfDocument } from '../../platform/pdf.ts';

/** What one card says. */
export interface Card {
  name: string;
  /** Someone too young for a Section has none. */
  section: string | null | undefined;
  /** Null for a Learner. */
  memberNumber: string | null;
  /** What the QR code holds. */
  token: string;
}

/** The size of a bank card, so that it fits the usual holders. All sizes here are in millimetres. */
const CARD = { width: 85.6, height: 54, padding: 5 };
const COLUMNS = 2;
const ROWS = 5;
const PAGE = { width: 210, height: 297 };
const GRID = {
  left: (PAGE.width - COLUMNS * CARD.width) / 2,
  top: (PAGE.height - ROWS * CARD.height) / 2,
};

/** Without the white around it, which must be at least four of its squares wide. */
const QR_SIZE = 28;
const QR = {
  left: CARD.width - CARD.padding - QR_SIZE,
  top: CARD.height - CARD.padding - QR_SIZE,
};
const TEXT_WIDTH = QR.left - CARD.padding - 5;

const INK = '#1c251a';
const INK_SOFT = '#536050';
const GREEN = '#24591a';
const GUIDE = '#7f8d7a';

/** An A4 file with ten cards on a page, side by side, so that one cut separates two of them. */
export function makeCardSheets(
  cards: readonly Card[],
  t: ReadText,
  createdAt: Date,
): Promise<Buffer> {
  const perPage = COLUMNS * ROWS;
  return makePdf({ title: t('cards:title', {}), createdAt }, async (doc, rest) => {
    for (let start = 0; start < cards.length; start += perPage) {
      const onPage = cards.slice(start, start + perPage);
      doc.addPage();
      drawGuides(doc, onPage.length);
      onPage.forEach((card, index) => {
        const column = index % COLUMNS;
        const row = Math.floor(index / COLUMNS);
        doc.save();
        doc.translate(mm(GRID.left + column * CARD.width), mm(GRID.top + row * CARD.height));
        drawCard(doc, card, t);
        doc.restore();
      });
      await rest();
    }
  });
}

/** Lines to cut along. They go on past the cards, to lay a ruler or a cutting machine against. */
function drawGuides(doc: PdfDocument, count: number): void {
  const beyond = 6;
  const right = GRID.left + Math.min(count, COLUMNS) * CARD.width;
  const bottom = GRID.top + Math.ceil(count / COLUMNS) * CARD.height;
  for (let x = GRID.left; x < right + 1; x += CARD.width) {
    doc.moveTo(mm(x), mm(GRID.top - beyond)).lineTo(mm(x), mm(bottom + beyond));
  }
  for (let y = GRID.top; y < bottom + 1; y += CARD.height) {
    doc.moveTo(mm(GRID.left - beyond), mm(y)).lineTo(mm(right + beyond), mm(y));
  }
  doc.lineWidth(0.4).dash(3, { space: 2 }).stroke(GUIDE).undash();
}

function drawCard(doc: PdfDocument, { name, section, memberNumber, token }: Card, t: ReadText) {
  const { padding } = CARD;
  const logo = 12;
  doc.image(LOGO, mm(padding), mm(3.5), { width: mm(logo) });
  const besideLogo = {
    left: padding + logo + 2.5,
    width: CARD.width - 2 * padding - logo - 2.5,
  };
  doc.fillColor(GREEN);
  write(doc, t('app:school', {}), { ...besideLogo, top: 4, height: 6, bold: true, sizes: [11, 7] });
  doc.fillColor(INK_SOFT);
  write(doc, t('app:sundaySchool', {}), { ...besideLogo, top: 9.7, height: 5, sizes: [8, 6] });

  const text = { left: padding, width: TEXT_WIDTH };
  doc.fillColor(INK);
  write(doc, name, { ...text, top: 19, height: 14, bold: true, sizes: [11, 5] });
  if (section) write(doc, section, { ...text, top: 34, height: 5, sizes: [9, 4] });
  if (memberNumber) {
    doc.fillColor(INK_SOFT);
    write(doc, t('membership:fields.memberNumber', {}), {
      ...text,
      top: 39.3,
      height: 3.5,
      sizes: [6.5, 5],
    });
  }
  doc.fillColor(GREEN);
  const standing = memberNumber ?? t('people:learner', {});
  write(doc, standing, { ...text, top: 42, height: 7, bold: true, sizes: [14, 7] });

  doc.fillColor('black');
  drawQrCode(doc, token);
}

interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
  bold?: boolean;
  /** The size in points to begin with, and the smallest if the text is too long for the place. */
  sizes: readonly [largest: number, smallest: number];
}

/** Writes in the largest size that leaves every word whole and all of the text in its place. */
function write(doc: PdfDocument, text: string, place: Place): void {
  const width = mm(place.width);
  const height = mm(place.height);
  const [largest, smallest] = place.sizes;
  const words = text.split(' ');
  doc.font(place.bold ? FONT.bold : FONT.regular);
  const fits = (size: number) => {
    doc.fontSize(size);
    return (
      doc.heightOfString(text, { width }) <= height &&
      words.every((word) => doc.widthOfString(word) <= width)
    );
  };
  let size = largest;
  while (!fits(size) && size > smallest) size -= 0.5;
  doc.text(text, mm(place.left), mm(place.top), { width, height, ellipsis: true });
}

/** One shape for the whole code: squares drawn one by one can show thin white lines in between. */
function drawQrCode(doc: PdfDocument, token: string): void {
  const { size, data } = QRCode.create(token, { errorCorrectionLevel: 'Q' }).modules;
  const square = mm(QR_SIZE) / size;
  data.forEach((dark, index) => {
    if (!dark) return;
    const [column, row] = [index % size, Math.floor(index / size)];
    doc.rect(mm(QR.left) + column * square, mm(QR.top) + row * square, square, square);
  });
  doc.fill();
}
