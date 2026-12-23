import { create } from 'qrcode';
import styles from './two-step.module.css';

/** The white edge that scanners need around the code. */
const EDGE = 4;

/** Drawn in the browser: what it holds must not go to any other service. */
export function QrCode({ content, label }: { content: string; label: string }) {
  const { size, data } = create(content, { errorCorrectionLevel: 'M' }).modules;
  const squares = Array.from(data)
    .map((dark, index) => (dark ? `M${index % size} ${Math.floor(index / size)}h1v1h-1z` : ''))
    .join('');
  const width = size + 2 * EDGE;
  return (
    <svg
      role="img"
      aria-label={label}
      className={styles.qr}
      viewBox={`${-EDGE} ${-EDGE} ${width} ${width}`}
      shapeRendering="crispEdges"
    >
      <path d={squares} />
    </svg>
  );
}
