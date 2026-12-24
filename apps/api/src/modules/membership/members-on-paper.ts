import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { RecordedDate } from '@wbssms/shared/calendar';
import { isOldDate } from '@wbssms/shared/membership';
import { forChunks } from '../../platform/database/chunks.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { type Changes, changesBetween } from '../audit/index.ts';
import { Sections } from '../settings/index.ts';
import { evidenceIn } from './evidence.ts';
import type { ExistingMember } from './existing-members.ts';
import { sectionNeeded } from './form-rules.ts';
import { MemberNumbers } from './member-numbers.ts';
import { standingOnPaper } from './standing-on-paper.ts';
import { categoryPeriod, decision, form, membership, statusPeriod } from './tables.ts';

export interface MemberToRecord {
  personId: string;
  /** To which `checkExistingMember` had no objection. */
  member: ExistingMember;
  birthDate: RecordedDate;
  /** Their Section today, whose letter begins the Member Number. */
  sectionId: string | null;
  /** Whether they were a Learner before this import, and not only in the file. */
  wasLearner: boolean;
}

/** Records Memberships that began on paper, thousands in one transaction. */
@Injectable()
export class MembersOnPaper {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(MemberNumbers) private readonly numbers: MemberNumbers,
  ) {}

  /**
   * Call it last in the transaction that registers these people, none of whom is a Member: from here
   * on, everyone who files a Form with the same letter and year waits until it ends. Gives what
   * belongs in the audit entry of each person.
   */
  async record(members: readonly MemberToRecord[]): Promise<Map<string, Changes>> {
    const today = this.clock.today();
    const letters = new Map(
      (await this.sections.on(today)).map(({ id, letter }) => [id, letter] as const),
    );
    const prepared = members.map(({ personId, member, birthDate, sectionId, wasLearner }) => {
      const letter = sectionId && letters.get(sectionId);
      if (!letter) throw sectionNeeded();
      const standing = standingOnPaper(member, birthDate, today);
      return { id: randomUUID(), personId, member, letter, standing, wasLearner };
    });
    const memberNumbers = await this.numbers.issueAll(
      prepared.map(({ letter, member }) => ({ letter, joinedOn: member.joinedOn.date })),
    );
    const { connection } = this.database;
    const recordedAt = this.clock.now();
    const recordedBy = this.actor.get()?.id ?? null;
    await forChunks(
      prepared.map(({ id, personId, member }, index) => ({
        ...{ id, personId, memberNumber: memberNumbers[index]! },
        ...{ joinedOn: member.joinedOn.date, oldPaperId: member.oldPaperId },
      })),
      (some) => connection.insert(membership).values(some),
    );
    const ofEach = <T extends object>(
      list: (standing: (typeof prepared)[number]['standing']) => T[],
    ) =>
      prepared.flatMap(({ id: membershipId, standing }) =>
        list(standing).map((item) => ({ ...item, membershipId })),
      );
    await forChunks(
      prepared.flatMap(({ id: membershipId, standing, wasLearner }) =>
        standing.forms.map(({ id, form: filed, filedOn }) => ({
          ...evidenceIn(filed),
          ...{ id, membershipId, type: filed.type, filedOn, recordedAt },
          isDateToCheck: wasLearner && isOldDate(filedOn, today),
        })),
      ),
      (some) => connection.insert(form).values(some),
    );
    await forChunks(
      ofEach(({ decisions }) =>
        decisions.map((decided) => ({ ...decided, recordedAt, recordedBy })),
      ),
      (some) => connection.insert(decision).values(some),
    );
    await forChunks(
      ofEach(({ categories }) => categories),
      (some) => connection.insert(categoryPeriod).values(some),
    );
    await forChunks(
      ofEach(({ statuses }) => statuses),
      (some) => connection.insert(statusPeriod).values(some),
    );
    return new Map(
      prepared.map(({ personId, member }, index) => [
        personId,
        {
          ...changesBetween(null, { memberNumber: memberNumbers[index]! }, { sensitive: [] }),
          // The same for everyone. Auditors may not know the standing of a person, nor learn it from
          // the names of the fields.
          ...changesBetween(
            null,
            {
              ...{ joinedOn: member.joinedOn.date, oldPaperId: member.oldPaperId },
              ...{ category: member.category, status: member.status },
            },
            { sensitive: 'all' },
          ),
        },
      ]),
    );
  }
}
