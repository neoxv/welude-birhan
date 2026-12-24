import { daysAfter, type IsoDate, toEthiopian, yearsBefore } from '@wbssms/shared/calendar';
import type { ImportColumn } from '@wbssms/shared/import';
import type { Category, Status } from '@wbssms/shared/standing';
import { soundKey } from '../../modules/people/index.ts';
import type { Chance } from './chance.ts';

/** A row of the template. */
export type Row = Partial<Record<ImportColumn, string>>;

export interface MadeUpPerson {
  row: Row;
  age: number;
  /** Null for a Learner. */
  category: Category | null;
  status: Status | null;
}

/** Everyone's grandfather, so that nobody can be taken for a real person on any page or paper. */
const GRANDFATHER = 'Example';

const WOMEN =
  'Abeba Almaz Askale Aster Ayantu Bethlehem Birtukan Bruktawit Chaltu Desta Elsabet Emebet Eyerusalem Fikirte Genet Hana Hirut Hiwot Kidist Konjit Lemlem Liya Mahlet Marta Mekdes Meron Meseret Mihret Mulu Netsanet Rahel Roman Ruth Saba Sara Selam Senait Sosina Tigist Tirunesh Tsehay Tsion Wubit Yeshi Yodit Zenebech Zinash Alganesh Amsale Azeb Bizunesh Debritu Etenesh Felekech Gelila Haregewoin Kalkidan Kebebush Leilti Makeda Maritu Medhanit Nardos Nigist Orit Rediet Rekik Samrawit Selamawit Serkalem Shewaye Sinidu Tenagne Tizita Turunesh Weynshet Workinesh Yemisrach Zewditu';
const MEN =
  'Abebe Abel Abiy Abraham Adane Alemu Amanuel Asfaw Ashenafi Bekele Belay Berhanu Biniam Biruk Dagim Daniel Dawit Demeke Dereje Elias Endale Ephrem Eskinder Fasil Fikru Getachew Girma Habtamu Haile Henok Isayas Kaleb Kassahun Kebede Kidane Leul Mamo Mekonnen Melaku Mesfin Mikael Minas Mulugeta Nahom Natnael Negash Petros Robel Samson Samuel Seifu Sileshi Solomon Surafel Tadesse Tamrat Tekle Temesgen Tesfaye Tewodros Tilahun Wondimu Worku Yared Yohannes Yonas Yosef Zelalem Zerihun';
/** Other ways to write some of the names, which the check for duplicates takes for the same. */
export const SPELLINGS: Readonly<Record<string, string>> = {
  Haile: 'Hayle',
  Hana: 'Hanna',
  Mikael: 'Michael',
  Sara: 'Sarah',
  Tewodros: 'Tedros',
  Yohannes: 'Yohanes',
};

/** Makes up people as they would be on the paper forms of the school on one day. */
export class MadeUpPeople {
  readonly #used = new Set<string>();
  #phones = 0;
  /** The last guardian, whose next child may come soon after. */
  #parent: { row: Row; father: string | undefined } | undefined;

  constructor(
    private readonly chance: Chance,
    private readonly today: IsoDate,
  ) {}

  /** `number` decides what everyone needs some of, so that there are some among a few people too. */
  next(number: number): MadeUpPerson {
    const age = this.#age(number);
    const gender = this.chance.is(0.55) ? 'Female' : 'Male';
    const { category, status, row: standing } = this.#standing(number, age);
    const isChild = age < 18;
    const guardian = isChild ? this.#guardian() : undefined;
    const givenAndFather = this.#names(gender === 'Female' ? WOMEN : MEN, guardian?.father);
    const row: Row = {
      ...{ ...givenAndFather, grandfatherName: GRANDFATHER, gender },
      ...this.#birth(age, category),
      ...((!isChild || (age > 14 && this.chance.is(0.4))) && { phone: this.#phone() }),
      ...guardian?.row,
      ...standing,
      // One in three forms was filled in with the essentials only.
      ...(this.chance.is(0.67) && this.#details(age)),
    };
    return { row, age, category, status };
  }

  #age(number: number): number {
    // Someone for Special Regular every 60 people, and so on; see `#standing`.
    if (number % 60 === 7) return this.chance.from(46, 70);
    if (number % 20 < 3) return this.chance.from(23, 45);
    const share = this.chance.next();
    if (share < 0.3) return this.chance.from(4, 10);
    if (share < 0.48) return this.chance.from(11, 14);
    // Nobody close to 18, whose Category would change while the file is on its way.
    if (share < 0.6) return this.chance.from(15, 16);
    if (share < 0.85) return this.chance.from(19, 30);
    return this.chance.from(31, 70);
  }

  #birth(age: number, category: Category | null): Row {
    const birthday = daysAfter(yearsBefore(this.today, age), -this.chance.from(20, 330));
    const { year } = toEthiopian(birthday);
    // Whether a Child is 18 must be certain, or they belong on a list for review.
    if (category !== 'child' && this.chance.is(0.2)) return { birthDate: `${year}` };
    return { birthDate: typed(birthday) };
  }

  #standing(
    number: number,
    age: number,
  ): { category: Category | null; status: Status | null; row: Row } {
    const now = toEthiopian(this.today).year;
    const born = now - age;
    const paper = this.chance.is(0.7) ? { oldPaperId: `EX/${number}` } : {};
    if (number % 60 === 7) {
      const yearJoined = this.chance.from(Math.max(born + 20, now - 40), now - 23);
      return {
        ...{ category: 'special_regular', status: 'active' },
        row: {
          ...{ ...paper, ...ACCEPTED, category: 'Special Regular' },
          ...{ yearJoined: `${yearJoined}`, regularSince: `${yearJoined + 1}` },
        },
      };
    }
    if (number % 60 === 21) {
      return {
        ...{ category: 'honorary', status: 'active' },
        row: {
          ...{ ...paper, category: 'Honorary', yearJoined: `${now - this.chance.from(1, 3)}` },
          honoraryDecision: `EX/${number}`,
        },
      };
    }
    if (this.chance.is(0.18)) return { category: null, status: null, row: {} };
    if (age < 18) {
      const yearJoined = this.chance.from(Math.min(born + 6, now - 1), now - 1);
      // Nobody joins before the age of four.
      if (age < 7) return { category: null, status: null, row: {} };
      return {
        ...{ category: 'child', status: 'active' },
        row: { ...paper, category: 'Child', yearJoined: `${yearJoined}` },
      };
    }
    if (number % 20 > 2 && this.chance.is(0.2)) {
      return {
        ...{ category: 'candidate', status: 'probation' },
        row: {
          ...{ ...paper, category: 'Candidate', yearJoined: `${now - 1}` },
          completionVerified: this.chance.is(0.8) ? 'Yes' : 'No',
        },
      };
    }
    // Whoever joined earlier was a child then, and would need the day of the Permanent Form too.
    const grownUp = born + 19;
    const yearJoined = this.chance.from(Math.max(grownUp, now - 15), Math.max(grownUp, now - 2));
    const regular = {
      ...{ ...paper, ...ACCEPTED, category: 'Regular', yearJoined: `${yearJoined}` },
      completionVerified: this.chance.is(0.9) ? 'Yes' : 'No',
    };
    return { category: 'regular', ...this.#status(number, regular) };
  }

  /** Some of the Regular Members are not Active. */
  #status(number: number, regular: Row): { status: Status; row: Row } {
    const since = typed(daysAfter(this.today, -this.chance.from(20, 60)));
    const until = typed(daysAfter(this.today, this.chance.from(120, 200)));
    if (number % 40 === 1) {
      const row = { ...regular, status: 'On Leave', statusSince: since, statusUntil: until };
      return { status: 'on_leave', row };
    }
    if (number % 80 === 2) {
      const row = {
        ...{ ...regular, status: 'Suspended', statusSince: since, statusUntil: until },
        ...{ statusReason: 'A made-up reason', statusDecision: `EX/${number}/S` },
      };
      return { status: 'suspended', row };
    }
    if (number % 80 === 42) {
      const row = {
        ...{ ...regular, status: 'Terminated', statusSince: since },
        ...{ terminationReason: 'Withdrawal', statusReason: 'A made-up reason' },
      };
      return { status: 'terminated', row };
    }
    return { status: 'active', row: regular };
  }

  /** A parent of one, two or three children, with a phone of their own. */
  #guardian(): { row: Row; father: string | undefined } {
    if (!this.#parent || this.chance.is(0.55)) {
      const isFather = this.chance.is(0.5);
      const { givenName, fatherName } = this.#names(isFather ? MEN : WOMEN);
      this.#parent = {
        row: {
          ...{ guardianGivenName: givenName, guardianFatherName: fatherName },
          ...{ guardianGrandfatherName: GRANDFATHER, guardianPhone: this.#phone() },
          guardianRelationship: 'Parent',
        },
        father: isFather ? givenName : undefined,
      };
    }
    const consent = this.chance.is(0.8) && {
      consentMethod: this.chance.oneOf(['On paper', 'In person']),
      consentDate: typed(daysAfter(this.today, -this.chance.from(1, 200))),
    };
    return { row: { ...this.#parent.row, ...consent }, father: this.#parent.father };
  }

  /** Two names that nobody else has, however they are spelled. */
  #names(given: string, father?: string): { givenName: string; fatherName: string } {
    for (let attempt = 0; attempt < 1_000; attempt++) {
      const givenName = this.chance.oneWordOf(given);
      // After some attempts, all children of this father have been named.
      const fatherName = (attempt < 40 && father) || this.chance.oneWordOf(MEN);
      const key = `${soundKey(givenName)} ${soundKey(fatherName)}`;
      if (givenName === fatherName || this.#used.has(key)) continue;
      this.#used.add(key);
      return { givenName, fatherName };
    }
    throw new Error('There are not enough names for so many people');
  }

  /** From 0900 000 001 on: numbers that nobody is given. */
  #phone(): string {
    return `0900${String((this.#phones += 1)).padStart(6, '0')}`;
  }

  #details(age: number): Row {
    return {
      ...{ baptismalName: this.chance.oneWordOf('Gebremariam Welettemariam Haileselassie') },
      placeOfBirth: this.chance.oneWordOf('Adama Ambo Bahirdar Debrebirhan Gondar Hawassa Jimma'),
      subCity: this.chance.oneWordOf('Arada Bole Gulele Kirkos Lideta Yeka'),
      woreda: String(this.chance.from(1, 14)),
      houseNumber: `EX-${this.chance.from(1, 2_000)}`,
      ...{ emergencyName: 'Emergency Example', emergencyPhone: '0900000000' },
      ...(age > 24 && {
        occupation: this.chance.oneOf(['Teacher', 'Health worker', 'Engineer', 'Trader', 'Driver']),
        employment: this.chance.oneOf(['Employed', 'Employed', 'Self-employed', 'Unemployed']),
        educationLevel: this.chance.oneOf(['Secondary school', "Bachelor's degree"]),
      }),
    };
  }
}

const ACCEPTED = { believerDeclared: 'Yes', bylawsAccepted: 'Yes' };

/** A day as it is typed into the template. */
function typed(date: IsoDate): string {
  const { year, month, day } = toEthiopian(date);
  return [day, month].map((part) => String(part).padStart(2, '0')).join('/') + `/${year}`;
}
