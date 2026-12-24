/** What the operator hears without looking: frequencies in hertz, one after the other. */
const sounds = {
  /** Up. */
  checkedIn: [880, 1320],
  /** Up, and then something more. */
  suspended: [880, 1320, 660, 660],
  /** Twice the same. */
  repeat: [660, 660],
  /** Long and low. */
  refused: [196, 147, 147],
} as const;
export type Sound = keyof typeof sounds;

const SECONDS_EACH = 0.14;
let audio: AudioContext | undefined;

/** Call it while handling a tap: browsers on phones play nothing before one. */
export function allowSound(): void {
  audio ??= new AudioContext();
  void audio.resume();
}

export function play(sound: Sound): void {
  if (!audio) return;
  // Someone may have called in the meantime, which stops all sound.
  void audio.resume();
  for (const [index, frequency] of sounds[sound].entries()) {
    const start = audio.currentTime + index * SECONDS_EACH;
    const end = start + SECONDS_EACH;
    const tone = new OscillatorNode(audio, {
      type: sound === 'refused' ? 'square' : 'sine',
      frequency,
    });
    const volume = new GainNode(audio, { gain: 0.4 });
    // Without fading out, each tone ends in a click. It also keeps two equal ones apart.
    volume.gain.setValueAtTime(0.4, end - 0.05);
    volume.gain.linearRampToValueAtTime(0, end - 0.01);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(end);
  }
}
