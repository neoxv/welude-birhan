import {
  areAlike,
  fits,
  type Part,
  partsOf,
  type Sound,
  soundOf,
  vowelsFit,
  withoutFirst,
} from './sounds.ts';

/** How well what was typed fits a name: 0 is the same name, 1 its beginning, 2 less than that. */
export type Closeness = 0 | 1 | 2;

/**
 * Finds names by a typed word, which may be only a part of the name, be spelled another way, or both.
 * It looks at each word of a name such as Haile Mariam, and at all of it. `soundAlike` is stricter,
 * because it decides whether two whole names are one.
 */
export function nameFinder(typed: string): (name: string) => Closeness | undefined {
  const word = plain(typed).replace(/^[./-]+|[./-]+$/g, '');
  if (!/^[a-z][a-z./-]*$/.test(word)) return () => undefined;
  if (word.length < 3) {
    // One or two letters sound like the beginning of too many names.
    return (name) => {
      const { words } = comparedBy(name);
      if (words.some(({ text }) => text === word)) return 0;
      return words.some(({ text }) => text.startsWith(word)) ? 1 : undefined;
    };
  }
  const parts = partsOf(word);
  const sounds = beginningSounds(word);
  const finished = irregular.filter((name) => name.startsWith(word)).map(partsOf);
  const initials = usuallyShortened
    .map(soundOf)
    .filter((name) => sounds.some((sound) => isHeardAt(sound, name, 0)))
    .map(({ consonants }) => consonants[0]!);
  return (name) => {
    const { words } = comparedBy(name);
    if (words.some(({ text }) => text === word)) return 0;
    if (words.some(({ text }) => text.startsWith(word))) return 1;
    if (words.some(({ text, parts: other }) => text.length > 2 && areAlike(parts, other))) return 0;
    const whole = words[0]!;
    const isFound =
      whole.text.includes(word) ||
      sounds.some((sound) => isHeardIn(sound, whole.parts)) ||
      isShortFor(parts, whole.parts) ||
      finished.some((spelling) => areAlike(spelling, whole.parts)) ||
      initials.some((initial) =>
        whole.parts.some((part) => 'initials' in part && part.initials.includes(initial)),
      );
    return isFound ? 2 : undefined;
  };
}

/** Phones and word processors type another apostrophe than the one on record. */
const plain = (name: string) =>
  name
    .toLowerCase()
    .replace(/['\u2018\u2019\u02bc`]/g, '')
    .trim();

/** A name with what it is compared by: all of it, and then each of its words. */
interface Compared {
  words: { text: string; parts: Part[] }[];
}
const compared = new Map<string, Compared>();

function comparedBy(name: string): Compared {
  const before = compared.get(name);
  if (before) return before;
  const whole = plain(name);
  const words = [...new Set([whole, ...whole.split(/[ ./-]+/).filter(Boolean)])];
  const prepared = { words: words.map((text) => ({ text, parts: partsOf(text) })) };
  if (compared.size > 50_000) compared.clear();
  compared.set(name, prepared);
  return prepared;
}

/** Spellings of which the beginning alone does not tell what the name is. */
const irregular = [
  ...['agegnehu', 'agenyehu', 'alemaheyu', 'alemayehou', 'amanuel', 'david', 'desaleny'],
  ...['egziabher', 'elizabeth', 'emanuel', 'emmanuel', 'estephanos', 'gebregziabher'],
  ...['gebreigziabher', 'gebrezgabher', 'georgis', 'getachow', 'gorgis', 'heywot', 'immanuel'],
  ...['isaac', 'ishak', 'joseph', 'mehammed', 'michael', 'michel', 'mokonnen', 'natanael'],
  ...['rachel', 'salomon', 'sammuel', 'samuel', 'selomon', 'senbet', 'solomen', 'stephanos'],
  ...['tedros', 'teodros', 'theodros', 'yeshak', 'yisak', 'yisehak', 'yoseph', 'zeudu', 'zion'],
];

/** What the first letter of a name such as G/Mariam or H/Selassie usually stands for. */
const usuallyShortened = ['gebre', 'habte', 'haile', 'kidane', 'tekle', 'tsege', 'wolde'];

/** Letters that make another sound together with the one before. */
const makesAnother: Record<string, string> = { c: 'h', g: 'n', n: 'y', p: 'h', s: 'h', t: 'hs' };

/** How a word may sound that is not finished: the letters to come can change the last one. */
function beginningSounds(word: string): Sound[] {
  const last = word.at(-1)!;
  const next = /[aeiou]/.test(last) ? [] : [...'aeiou', ...(makesAnother[last] ?? '')];
  return ['', ...next].flatMap((letter) => {
    const [part, ...more] = partsOf(word + letter);
    if (!part || !('consonants' in part) || more.length > 0) return [];
    const vowels = letter ? [...part.vowels.slice(0, -1), ''] : part.vowels;
    return [{ consonants: part.consonants, vowels }];
  });
}

/** Whether a name begins like this or, for three consonants or more, has it anywhere. */
function isHeardIn(sound: Sound, [first, second]: Part[]): boolean {
  if (!first) return false;
  if ('consonants' in first) {
    if (isHeardAt(sound, first, 0)) return true;
    const inside = sound.consonants.startsWith("'") ? withoutFirst(sound) : sound;
    if (inside.consonants.length < 3) return false;
    const { length } = first.consonants;
    for (let from = 1; from < length; from++) if (isHeardAt(inside, first, from)) return true;
    return false;
  }
  // Of Gebremariam, enough has to be typed to tell G/Mariam from G/Selassie.
  if (!second || !('consonants' in second)) return false;
  const { consonants, vowels } = sound;
  if (!first.initials.includes(consonants[0]!)) return false;
  for (let from = 1; from < consonants.length - 1; from++) {
    const rest = { consonants: consonants.slice(from), vowels: vowels.slice(from) };
    if (isHeardAt(rest, second, 0)) return true;
  }
  return false;
}

const isHeardAt = (part: Sound, whole: Sound, from: number): boolean =>
  whole.consonants.startsWith(part.consonants, from) && vowelsFit(part, whole, from, true);

/** Whether a word such as G/Mar is short for the beginning of a name. */
const isShortFor = (word: Part[], [whole, ...more]: Part[]): boolean =>
  word.length > 1 &&
  !!whole &&
  'consonants' in whole &&
  more.length === 0 &&
  fits(word, whole, 0, true);
