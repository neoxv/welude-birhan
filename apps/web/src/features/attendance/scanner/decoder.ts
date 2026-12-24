import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

/** Without this the decoder would come from a public server at every visit. */
const ownDecoder = {
  overrides: {
    locateFile: (file: string, directory: string) =>
      file.endsWith('.wasm') ? wasmUrl : directory + file,
  },
};

/** Fetches the decoder ahead of the first scan. Fails if it cannot be had. */
export async function loadDecoder(): Promise<void> {
  await prepareZXingModule({ ...ownDecoder, fireImmediately: true });
}

/** The longer side of the picture that is searched. More takes longer and finds nothing else. */
const LONGEST_SIDE = 800;
export const NOTHING: Look = { codes: [], hasUnread: false };
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', { willReadFrequently: true });

/** What the camera sees at one moment. */
export interface Look {
  /** What the QR codes say. */
  codes: string[];
  /** Whether there is something like a QR code that cannot be read, such as a worn or bent one. */
  hasUnread: boolean;
}

/**
 * Looks for the QR codes that can be seen in the video now. It looks only at the part of the picture
 * that the page shows, so that nobody is scanned who is not on the screen. The picture stays here.
 */
export async function readCodes(video: HTMLVideoElement): Promise<Look> {
  const { videoWidth, videoHeight, clientWidth, clientHeight } = video;
  if (!context || !videoWidth || !clientWidth || !clientHeight) return NOTHING;
  // As `object-fit: cover` does.
  const zoom = Math.max(clientWidth / videoWidth, clientHeight / videoHeight);
  const [width, height] = [clientWidth / zoom, clientHeight / zoom];
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.drawImage(
    video,
    ...[(videoWidth - width) / 2, (videoHeight - height) / 2, width, height],
    ...([0, 0, canvas.width, canvas.height] as const),
  );
  const found = await readBarcodes(context.getImageData(0, 0, canvas.width, canvas.height), {
    formats: ['QRCode'],
    textMode: 'Plain',
    maxNumberOfSymbols: 4,
    returnErrors: true,
  });
  const read = found.filter(({ isValid }) => isValid);
  return {
    codes: [...new Set(read.map(({ text }) => text))],
    hasUnread: read.length < found.length,
  };
}
