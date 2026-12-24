import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { CardHolders, CardOfPerson } from '@wbssms/shared/cards';
import { fullName } from '@wbssms/shared/people';
import type { Language } from '@wbssms/shared/preferences';
import { nameOf } from '@wbssms/shared/settings';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { textsIn } from '../../platform/texts.ts';
import { AuditTrail } from '../audit/index.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { Sections } from '../settings/index.ts';
import { CardCodes, codeChanged } from './card-codes.ts';
import { makeCardSheets } from './card-sheets.ts';

/** Member Cards: who can have one, and the file to print. */
@Injectable()
export class Cards {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(CardCodes) private readonly codes: CardCodes,
  ) {}

  /** Everyone in the Section today who can have a card. The caller checks the access. */
  async holdersIn(sectionId: string): Promise<CardHolders> {
    const people = (await this.people.inSections([sectionId])).filter(canHaveCard);
    const codes = await this.codes.latestOf(people.map(({ id }) => id));
    return {
      items: people.map((person) => ({ ...person, code: shown(codes.get(person.id)) })),
    };
  }

  async of(person: PersonOnDay): Promise<CardOfPerson> {
    const codes = await this.codes.latestOf([person.id]);
    return {
      canPrint: canHaveCard(person),
      code: shown(codes.get(person.id)),
      otherCards: await this.codes.extraOf(person.id),
    };
  }

  /**
   * Makes a PDF file with a card for each of these people, in this order. Whoever has no code that
   * works is given one. The user needs `cards.manage` for every one of them.
   */
  async print(personIds: readonly string[], access: Access, language: Language): Promise<Buffer> {
    const { people, codes } = await this.database.transaction(async () => {
      await this.people.holdOffMerges();
      const people = await this.people.requireAllFor(access, 'cards.manage', personIds);
      if (!people.every(canHaveCard)) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'cards.no_card',
          'Only Learners, and Members who have not left, have a card',
        );
      }
      await this.codes.giveTo(personIds);
      const found = await this.codes.forPrinting(personIds);
      if (found.size < personIds.length) throw codeChanged();
      await this.audit.recordEvents(
        [...found].map(([personId, { id }]) => ({
          action: 'cards.printed',
          recordType: 'cards.code',
          recordId: id,
          personId,
        })),
      );
      return { people, codes: found };
    });

    const t = textsIn(language);
    const sections = new Map(
      (await this.sections.on(this.clock.today())).map((section) => [
        section.id,
        nameOf(t, 'sections', section),
      ]),
    );
    return makeCardSheets(
      people.map((person) => ({
        name: fullName(person),
        section: person.sectionId && sections.get(person.sectionId),
        memberNumber: person.memberNumber,
        token: codes.get(person.id)!.token,
      })),
      t,
      this.clock.now(),
    );
  }
}

const canHaveCard = ({ isLearner, memberNumber, status }: PersonOnDay): boolean =>
  isLearner || (memberNumber !== null && status !== 'terminated');

const shown = (code?: { id: string; issuedAt: Date; cancelledAt: Date | null }) =>
  code
    ? {
        id: code.id,
        issuedAt: code.issuedAt.toISOString(),
        cancelledAt: code.cancelledAt?.toISOString() ?? null,
      }
    : null;
