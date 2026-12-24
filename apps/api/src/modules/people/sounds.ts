/**
 * How a name sounds, for finding it under another English spelling (ADR 0003). There is no agreed
 * way to spell Ethiopian names. `test/people/spellings.ts` lists the usual ways, and names that
 * must stay apart.
 *
 * The key of a name is its consonants, with each group of letters for one sound made one. Spellings
 * of a name nearly always share it, but so do some different names, such as Girma and Girum. So the
 * vowels are compared too, as loosely as they are spelled.
 */
export interface Sound {
  /** One letter for each consonant. A vowel at the beginning counts as one, written `'`. */
  consonants: string;
  /** The vowel after each of them: `e` also for i, `o` also for u, or nothing. */
  vowels: string[];
}

/** A name such as `G/Mariam` or `Haile S.` has parts of which only the first letter is known. */
export type Part = Sound | { initials: string };

/** Spellings that follow no rule. They are found within longer names too, such as Gebremichael. */
const known: [RegExp, string][] = [
  [/t[eo]+(w[eo])?d[eo]?ros/, 'tewodros'],
  [/g[eiy]*org[ei]*s/, 'gyorges'],
  [/m[oue]+ham[aei]d/, 'mohamed'],
  [/mi[ck]h?[aei]*l/, 'mikael'],
  [/nat[aei]?n[ae]/, 'natna'],
  [/[ei]?g?z[iy]*g?[iy]*ab[ei]*h[ei]*r/, 'gzabher'],
  [/rachel/, 'rahel'],
  [/^yohan[ei]?s/, 'yohanes'],
  [/^y?[ei]+s[ei]?h?a[ckq]+$/, 'yishak'],
  [/^da[vw]i[dt]e?$/, 'dawit'],
  [/^[ei]li?[sz]ab[ei]t$/, 'elsabet'],
  [/^s[aeo]lom[eo]n$/, 'solomon'],
  [/^m[aeo]k[ou]n[aei]n$/, 'mekonen'],
  [/^zion$/, 'sion'],
];

/** Letters that stand for a sound, in the order in which they are read. */
const letters: [RegExp, string][] = [
  [/(.)\1+/g, '$1'],
  [/^jo(?=[hns])/, 'yo'],
  [/^ja(?=[ck]o)/, 'ya'],
  [/^jeru/, 'yeru'],
  [/ph/g, 'f'],
  [/th/g, 't'],
  [/chr/g, 'kr'],
  ...known,
  [/^s(?=[tp])/, 'es'],
  [/^gu(?=e)/, 'g'],
  // The sounds of sh, ch and gn are written S, C and N from here on.
  [/sh/g, 'S'],
  [/t?ch/g, 'C'],
  [/gn|ny(?=e|$)/g, 'N'],
  [/t[sz]/g, 's'],
  [/([kg])h/g, '$1'],
  [/x/g, 'ks'],
  [/[cq]k?/g, 'k'],
  [/v/g, 'b'],
  [/n(?=[bfp])/g, 'm'],
  // Vowels that glide into the next one, and h where it is not heard.
  [/ou/g, 'u'],
  [/([aeiou])h$/, '$1'],
  [/maheyu$/, 'mayu'],
  [/ye?hu$/, 'yu'],
  [/N(e?hu|ew|e?u)$/, 'Nu'],
  [/([aeo])i/g, '$1y'],
  [/[ei]+y(?=w)/g, 'e'],
  [/iy(?=[^aeiou]|$)/g, 'i'],
  [/^[ei]y(?=[aeiou])/, 'y'],
  [/iy?(?=[aou])/g, 'y'],
  [/u(?=[aei])/g, 'w'],
  [/([ae])u(?=[^aeiou])/g, '$1w'],
  [/ow$/, 'ew'],
  [/([^aeiouy])y(?=[^aeiou]|$)/g, '$1i'],
  [/w[ou]/g, 'we'],
  [/(.)\1+/g, '$1'],
];

export function soundOf(word: string): Sound {
  const read = letters.reduce((text, [group, sound]) => text.replace(group, sound), word);
  const sound: Sound = { consonants: '', vowels: [] };
  for (const [, consonant, vowels] of read.matchAll(/([^aeiou]|^)([aeiou]*)/g)) {
    if (!consonant && !vowels) continue;
    sound.consonants += consonant || "'";
    sound.vowels.push(/[ou]/.test(vowels!) ? 'o' : vowels!.includes('a') ? 'a' : vowels ? 'e' : '');
  }
  return sound;
}

/** What a name that begins with this letter may begin with when it is written out. */
const beginnings: Record<string, string> = { c: 'Ck', j: 'jy', p: 'pf', q: 'k', s: 'sS', t: 'ts' };
const initialsOf = (letter: string) =>
  beginnings[letter] ?? (/[aeiou]/.test(letter) ? "'y" : letter);

/** Names come back again and again, in every registration and every row of an import. */
const heard = new Map<string, Part[]>();

export function partsOf(name: string): Part[] {
  const before = heard.get(name);
  if (before) return before;
  const parts: Part[] = [];
  let word = '';
  const finish = () => {
    if (word) parts.push(soundOf(word));
    word = '';
  };
  for (const [, letters = '', end] of name
    .toLowerCase()
    .replaceAll("'", '')
    .matchAll(/([a-z]+)([^a-z]*)/g)) {
    // `Ge/Mariam` is short for the same as `G/Mariam`.
    if (letters.length === 1 || (letters.length === 2 && end!.startsWith('/'))) {
      finish();
      parts.push({ initials: initialsOf(letters[0]!) });
    } else word += letters;
  }
  finish();
  if (heard.size > 50_000) heard.clear();
  heard.set(name, parts);
  return parts;
}

/** Whether two names may be one, spelled differently, joined, separated or shortened. */
export const soundAlike = (one: string, other: string): boolean =>
  areAlike(partsOf(one), partsOf(other));

export function areAlike(a: Part[], b: Part[]): boolean {
  const [first, second] = [a[0], b[0]];
  if (a.length === 1 && b.length === 1 && first && second) {
    if ('consonants' in first && 'consonants' in second) return isSame(first, second);
  }
  const whole = (parts: Part[]) =>
    parts.length === 1 && 'consonants' in parts[0]! ? parts[0] : undefined;
  const [wholeA, wholeB] = [whole(a), whole(b)];
  if (wholeB) return fits(a, wholeB);
  if (wholeA) return fits(b, wholeA);
  // Both are shortened, so there is only their beginning and end to go by.
  return a.length === b.length && a.every((part, index) => mayBe(part, b[index]!));
}

/** What every spelling of a name begins with, also a shortened one. It narrows down a search. */
export function beginningsOf(name: string): string[] {
  const [first] = partsOf(name);
  if (!first) return [];
  return 'consonants' in first ? [first.consonants[0]!] : [...first.initials];
}

/** The consonants of a name, equal for all its spellings but the shortened ones. */
export const soundKey = (name: string): string =>
  partsOf(name)
    .map((part) => ('consonants' in part ? part.consonants : '?'))
    .join('');

const isSame = (a: Sound, b: Sound): boolean => a.consonants === b.consonants && vowelsFit(a, b, 0);

/**
 * Whether the vowels of `part` are those of `whole` from a position on. A part that `goesOn` may have
 * stopped before its last vowel.
 */
export function vowelsFit(part: Sound, whole: Sound, from: number, goesOn = false): boolean {
  return part.vowels.every((vowel, index) => {
    const other = whole.vowels[from + index]!;
    if (vowel === other) return true;
    if (goesOn && vowel === '' && index === part.vowels.length - 1) return true;
    const isLast = from + index === whole.vowels.length - 1;
    // At the end, a vowel makes another name of it: Abebe and Abeba, Berhan and Berhane. Only after
    // y and gn does e go unheard.
    if (isLast) return /[yN]$/.test(whole.consonants) && /^e?$/.test(vowel + other);
    return !(vowel + other).includes('o') && (vowel + other).includes('e');
  });
}

/** Whether a name of several parts, some shortened, can be this one, or its beginning if it `goesOn`. */
export function fits(parts: Part[], whole: Sound, from = 0, goesOn = false): boolean {
  const [part, ...rest] = parts;
  const { length } = whole.consonants;
  if (!part) return goesOn || from === length;
  if ('initials' in part) {
    if (from >= length || !part.initials.includes(whole.consonants[from]!)) return false;
    if (rest.length === 0) return true;
    for (let next = from + 1; next < length; next++) {
      if (fits(rest, whole, next, goesOn)) return true;
    }
    return false;
  }
  // A vowel between two parts belongs to the end of the first.
  const heardPart = from > 0 && part.consonants.startsWith("'") ? withoutFirst(part) : part;
  return (
    whole.consonants.startsWith(heardPart.consonants, from) &&
    vowelsFit(heardPart, whole, from, goesOn && rest.length === 0) &&
    fits(rest, whole, from + heardPart.consonants.length, goesOn)
  );
}

export const withoutFirst = ({ consonants, vowels }: Sound): Sound => ({
  consonants: consonants.slice(1),
  vowels: vowels.slice(1),
});

function mayBe(a: Part, b: Part): boolean {
  if ('initials' in a) {
    return [...a.initials].some((initial) =>
      'initials' in b ? b.initials.includes(initial) : b.consonants.startsWith(initial),
    );
  }
  return 'initials' in b ? mayBe(b, a) : isSame(a, b);
}
