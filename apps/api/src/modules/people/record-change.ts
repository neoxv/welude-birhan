import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HttpStatus } from '@nestjs/common';
import { needsReason, type PastValue } from '@wbssms/shared/editing';
import { ApiError } from '../../platform/api-error.ts';
import type { Clock } from '../../platform/clock.ts';
import type { CurrentActor } from '../../platform/current-actor.ts';

/** What every kind of change to a person's record has in common. */

export interface FieldChange<Field extends string = string> {
  field: Field;
  old: PastValue;
  new: PastValue;
}

/** The fields that differ, with both values. */
export function fieldChanges<T extends { [K in keyof T]: PastValue }>(
  before: T,
  after: T,
): FieldChange<keyof T & string>[] {
  return (Object.keys(after) as (keyof T & string)[])
    .filter((field) => !isDeepStrictEqual(before[field], after[field]))
    .map((field) => ({ field, old: before[field], new: after[field] }));
}

/** Refuses a save that started from an older state of the record, which it would partly undo. */
export function requireSameVersion(startedFrom: number, present: number): void {
  if (startedFrom === present) return;
  throw new ApiError(
    HttpStatus.CONFLICT,
    'editing.changed_meanwhile',
    'Someone else has changed the record since it was read. Read it again',
  );
}

export function requireReason(changes: readonly FieldChange[], reason: string | null): void {
  if (reason || !changes.some((change) => needsReason(change.field, change.old, change.new))) {
    return;
  }
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'editing.reason_needed',
    'Changing or clearing something that is recorded needs a reason',
    [{ path: 'reason', message: 'must be there' }],
  );
}

/** The columns that say who made a change, and when. */
export function madeNow(
  personId: string,
  clock: Clock,
  actor: CurrentActor,
  mergeId: string | null = null,
) {
  const user = actor.get();
  if (!user) throw new Error('Only a user can change a person');
  return {
    id: randomUUID(),
    personId,
    changedAt: clock.now(),
    changedBy: user.id,
    username: user.username,
    mergeId,
  };
}

/** Of a merge: why it was made, and its id. */
export interface MergeMade {
  id: string;
  reason: string;
}

/** What the other record said and this one does not, once the two are joined. */
export const notKept = <T extends { [K in keyof T]: PastValue }>(other: T, after: T) =>
  fieldChanges(other, after).filter(({ old }) =>
    Array.isArray(old) ? old.length > 0 : old !== null,
  );
