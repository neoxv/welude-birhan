import { open } from 'node:fs/promises';
import QRCode from 'qrcode';
import type { Picture } from '../../apps/api/test/support/read-cards.ts';
import type { Page } from './test.ts';

/** Square, so that a card in the middle is in sight on a wide screen and on a high one. */
const FRAME = { width: 480, height: 480, perSecond: 10 };

/**
 * Writes a video of cards that are held to a camera, for the camera that Chromium can make from a
 * file. It has no colours. Chromium plays it again and again.
 */
export async function film(
  path: string,
  scenes: { picture?: Picture; seconds: number }[],
): Promise<void> {
  const { width, height, perSecond } = FRAME;
  const file = await open(path, 'w');
  await file.write(`YUV4MPEG2 W${width} H${height} F${perSecond}:1 Ip A1:1 C420jpeg\n`);
  for (const { picture, seconds } of scenes) {
    const light = Buffer.alloc(width * height, 110);
    if (picture) {
      const left = Math.floor((width - picture.width) / 2);
      const top = Math.floor((height - picture.height) / 2);
      for (let y = 0; y < picture.height; y += 1) {
        for (let x = 0; x < picture.width; x += 1) {
          // Green is close enough to how light a colour is.
          const green = picture.data[(y * picture.width + x) * 4 + 1]!;
          light[(top + y) * width + left + x] = 16 + (green / 255) * 219;
        }
      }
    }
    const colour = Buffer.alloc((width * height) / 2, 128);
    const frame = Buffer.concat([Buffer.from('FRAME\n'), light, colour]);
    for (let count = 0; count < seconds * perSecond; count += 1) await file.write(frame);
  }
  await file.close();
}

/** A QR code that is not from a Member Card. */
export function pictureOfCode(text: string, square = 7): Picture {
  const { size, data } = QRCode.create(text).modules;
  const width = (size + 8) * square;
  const picture = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < size * square; y += 1) {
    for (let x = 0; x < size * square; x += 1) {
      if (!data[Math.floor(y / square) * size + Math.floor(x / square)]) continue;
      const at = ((y + 4 * square) * width + x + 4 * square) * 4;
      picture.fill(0, at, at + 3);
    }
  }
  return { data: picture, width, height: width };
}

interface Stage {
  /** What getUserMedia fails with next, as the browser names it. */
  problem?: string;
  show: (pictures: { base64: string; width: number; height: number }[]) => void;
  /** The frequencies of the tones that were played. */
  heard: number[];
  /** Whether the light of the phone is on. */
  light: boolean;
  isFilming: () => boolean;
}
declare global {
  interface Window {
    stage: Stage;
  }
}

/**
 * Gives the page a camera that a test can hold cards to, and listens to the sounds. Call it before
 * the page is opened. The video goes the same way through the page as that of a real camera.
 */
export async function installCamera(page: Page, { hasLight = false } = {}): Promise<void> {
  await page.addInitScript(
    ({ width, height, hasLight }) => {
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width, height });
      const context = canvas.getContext('2d')!;
      let stream: MediaStream | undefined;
      const stage: Stage = {
        heard: [],
        light: false,
        show(pictures) {
          context.fillStyle = 'dimgray';
          context.fillRect(0, 0, width, height);
          pictures.forEach(({ base64, ...size }, index) => {
            const bytes = Uint8ClampedArray.from(atob(base64), (sign) => sign.charCodeAt(0));
            const middle = (width * (index + 0.5)) / pictures.length;
            context.putImageData(
              new ImageData(bytes, size.width, size.height),
              middle - size.width / 2,
              (height - size.height) / 2,
            );
          });
        },
        isFilming: () => !!stream?.getTracks().some((track) => track.readyState === 'live'),
      };
      window.stage = stage;
      stage.show([]);
      // A canvas only gives a new picture when something is drawn, but a camera always does.
      setInterval(() => context.fillRect(0, 0, 1, 1), 66);
      navigator.mediaDevices.getUserMedia = async () => {
        if (stage.problem) throw new DOMException('Made up for a test', stage.problem);
        stream = canvas.captureStream(15);
        const [track] = stream.getVideoTracks() as [MediaStreamTrack];
        if (hasLight) {
          track.getCapabilities = () => ({ torch: true }) as MediaTrackCapabilities;
          track.applyConstraints = async (constraints) => {
            const [light] = constraints!.advanced as { torch: boolean }[];
            stage.light = light!.torch;
          };
        }
        return stream;
      };
      window.OscillatorNode = class extends OscillatorNode {
        constructor(audio: BaseAudioContext, options: OscillatorOptions = {}) {
          super(audio, options);
          stage.heard.push(options.frequency!);
        }
      };
    },
    { ...FRAME, hasLight },
  );
}

/** Holds cards to the camera until the next call. Without any, the camera sees an empty room. */
export async function hold(page: Page, ...pictures: Picture[]): Promise<void> {
  await page.evaluate(
    (shown) => window.stage.show(shown),
    pictures.map(({ data, width, height }) => ({
      base64: Buffer.from(data.buffer).toString('base64'),
      ...{ width, height },
    })),
  );
}

/** The tones since the last call. */
export const heard = (page: Page) => page.evaluate(() => window.stage.heard.splice(0));
