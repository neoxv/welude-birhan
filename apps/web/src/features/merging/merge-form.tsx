import { useMutation, useQueryClient } from '@tanstack/react-query';
import { EditableDetails } from '@wbssms/shared/editing';
import {
  isContested,
  joinedDetails,
  Merge,
  type MergeComparison,
  Merged,
  MergeField,
  type MergeSide,
} from '@wbssms/shared/merging';
import { fullName } from '@wbssms/shared/people';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ApiFailure, request } from '../../api.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { type Fact, Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { type Field, useShownDetails } from '../editing/shown-details.ts';
import { UnlikeCategory } from '../editing/unlike-category.tsx';
import { comparisonKey, useShownPeriod } from './merging.ts';
import styles from './merging.module.css';
import { Options } from './options.tsx';
import { SideBySide } from './side-by-side.tsx';

interface Props {
  comparison: MergeComparison;
  /** Gets the id of the record that goes on. */
  onJoined: (keptId: string) => void;
}

/**
 * Joins two records in two steps, because it can never be undone: choosing what to keep, and joining
 * them after a look at exactly what will be kept.
 */
export function MergeForm({ comparison, onJoined }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, setWrong } = useWrongFields(form);
  const shownPeriod = useShownPeriod();
  const [ready, setReady] = useState<Merge>();
  const { sides, outcome, state } = comparison;
  const join = useMutation({
    mutationFn: (answers: Merge) => request(Merged, 'POST', '/merges', answers),
    onSuccess: ({ id }) => onJoined(id),
    onError: (error) => {
      if (isAboutAge(error)) return;
      setReady(undefined);
      // The records may be others than those that were compared.
      void queryClient.invalidateQueries({ queryKey: comparisonKey });
    },
  });

  const check = (current: HTMLFormElement) => {
    const draft = readInputs(current, { state });
    const merged = sides.find(({ id }) => id !== draft.keptId);
    const { data, error } = Merge.safeParse({ ...draft, mergedId: merged?.id });
    const choices = (draft.choices ?? {}) as Merge['choices'];
    const wrong = [
      ...contested(sides)
        .filter((field) => !choices[field])
        .map((field) => `choices.${field}`),
      ...(outcome.sections.length > 1 && !draft.sectionOf ? ['sectionOf'] : []),
      ...(outcome.needsPrimaryGuardian && !draft.primaryGuardianOf ? ['primaryGuardianOf'] : []),
      ...(error?.issues.map(({ path }) => path.join('.')) ?? []),
    ];
    setWrong(wrong);
    if (data && wrong.length === 0) setReady(data);
  };
  const missing = (field: string) => (isWrong(field) ? t('merging:choose.missing') : undefined);
  const record = (index: number) => t('merging:compare.record', { number: index + 1 });

  return (
    <form
      ref={form}
      className={styles.part}
      noValidate
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (join.isPending) return;
        if (ready) return join.mutate(ready);
        join.reset();
        check(event.currentTarget);
      }}
    >
      {ready && (
        <Summary
          answers={ready}
          comparison={comparison}
          onChange={() => {
            join.reset();
            flushSync(() => setReady(undefined));
            form.current?.querySelector<HTMLElement>('input')?.focus();
          }}
        />
      )}
      <div className={styles.part} hidden={ready !== undefined}>
        <p>{t('merging:choose.explanation')}</p>
        <SideBySide sides={sides} mayChoose isWrong={isWrong} />
        {outcome.sections.length > 1 && (
          <Options
            legend={t('merging:choose.section')}
            name="sectionOf"
            error={missing('sectionOf')}
            options={outcome.sections.map(({ of, periods }) => ({
              value: of,
              label: (
                <>
                  {record(sides.findIndex(({ id }) => id === of))}
                  {periods.map((period) => (
                    <small key={period.startsOn}>{shownPeriod(period)}</small>
                  ))}
                </>
              ),
            }))}
          />
        )}
        {outcome.needsPrimaryGuardian && (
          <Options
            legend={t('merging:choose.guardian')}
            hint={t('merging:choose.guardianHint')}
            name="primaryGuardianOf"
            error={missing('primaryGuardianOf')}
            options={sides.map((side, index) => ({
              value: side.id,
              label: (
                <>
                  {guardianOf(side)}
                  <small>{record(index)}</small>
                </>
              ),
            }))}
          />
        )}
        <Options
          legend={t('merging:choose.record')}
          hint={t('merging:choose.recordHint')}
          name="keptId"
          error={missing('keptId')}
          options={sides.map((side, index) => ({
            value: side.id,
            label: (
              <>
                {record(index)}
                <small>{[fullName(side), side.memberNumber].filter(Boolean).join(' · ')}</small>
              </>
            ),
          }))}
        />
        <TextField
          label={t('merging:choose.reason')}
          name="reason"
          autoComplete="off"
          hint={t('merging:choose.reasonHint')}
          error={isWrong('reason') ? t('merging:choose.reasonWrong') : undefined}
        />
      </div>
      {join.error && !isAboutAge(join.error) && <Failure error={join.error} />}
      {ready && isAboutAge(join.error) && (
        <UnlikeCategory
          asked={join.error}
          busy={join.isPending}
          onConfirm={() => join.mutate({ ...ready, ageConfirmed: true })}
        />
      )}
      <Button type="submit" look="main" busy={join.isPending}>
        {t(ready ? 'merging:summary.submit' : 'merging:choose.next')}
      </Button>
    </form>
  );
}

/** The birth date that was chosen does not fit the Category, and may still be right. */
const isAboutAge = (error: unknown): error is ApiFailure =>
  error instanceof ApiFailure && error.code === 'editing.age_unlike_category';

const contested = ([one, other]: MergeComparison['sides']): MergeField[] =>
  MergeField.options.filter(
    (field) => one.details && other.details && isContested(one.details, other.details, field),
  );

function guardianOf({ family }: MergeSide): string {
  const guardian = family?.relatives.find(({ isPrimaryGuardian }) => isPrimaryGuardian);
  return guardian ? fullName(guardian) : '';
}

interface SummaryProps {
  answers: Merge;
  comparison: MergeComparison;
  onChange: () => void;
}

/** What will be on record afterwards. */
function Summary({ answers, comparison: { sides, outcome }, onChange }: SummaryProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const shownPeriod = useShownPeriod();
  const { label, show } = useShownDetails();
  const { keptId, mergedId, choices, sectionOf, primaryGuardianOf, reason } = answers;
  const kept = sides.find(({ id }) => id === keptId)!;
  const merged = sides.find(({ id }) => id === mergedId)!;
  const details = joinedDetails(
    { id: keptId, details: kept.details! },
    { id: mergedId, details: merged.details! },
    choices,
  );
  const sections =
    outcome.sections.length > 1
      ? outcome.sections.find(({ of }) => of === sectionOf)
      : outcome.sections[0];
  const periods = [...outcome.standing, ...(sections?.periods ?? [])];
  const guardian = outcome.needsPrimaryGuardian
    ? guardianOf(sides.find(({ id }) => id === primaryGuardianOf)!)
    : guardianOf(kept) || guardianOf(merged);

  const facts: (Fact | undefined | '' | null)[] = [
    [t('merging:choose.record'), t('merging:compare.record', { number: sides.indexOf(kept) + 1 })],
    outcome.memberNumber && [t('membership:fields.memberNumber'), outcome.memberNumber],
    ...(['category', 'status', 'section'] as const).map((kind): Fact | undefined => {
      const ofKind = periods.filter((period) => period.kind === kind);
      if (ofKind.length === 0) return undefined;
      return [
        t(`membership:timeline.kinds.${kind}`),
        ofKind.map((period) => <div key={period.startsOn}>{shownPeriod(period)}</div>),
      ];
    }),
    ...(Object.keys(EditableDetails.shape) as (keyof EditableDetails & Field)[]).map(
      (field): Fact | undefined => {
        const shown = show(field, details[field]);
        return shown ? [label(field), shown] : undefined;
      },
    ),
    guardian && [t('family:primaryGuardian'), guardian],
    [t('merging:choose.reason'), reason],
  ];
  const lostNumbers = sides
    .map(({ memberNumber }) => memberNumber)
    .filter((number) => number && number !== outcome.memberNumber);
  const ended = sides
    .flatMap(({ family }) => [...(family?.relatives ?? []), ...(family?.dependants ?? [])])
    .filter(({ id }) => outcome.endedTies.includes(id));

  return (
    <section className={styles.part} aria-labelledby="merge-summary">
      <h3 id="merge-summary" ref={heading} tabIndex={-1}>
        {t('merging:summary.title')}
      </h3>
      <p>
        <strong>{t('merging:summary.explanation')}</strong>
      </p>
      <Facts facts={facts} />
      <ul className={styles.effects}>
        <li>{t('merging:summary.everything')}</li>
        <li>{t('merging:summary.history')}</li>
        {lostNumbers.map((memberNumber) => (
          <li key={memberNumber}>{t('merging:summary.otherNumber', { memberNumber })}</li>
        ))}
        {ended.map((tie) => (
          <li key={tie.id}>{t('merging:summary.endedTie', { name: fullName(tie) })}</li>
        ))}
        {kept.hasCard && merged.hasCard && <li>{t('merging:summary.cards')}</li>}
        {outcome.sharedSessions > 0 && (
          <li>{t('merging:summary.sessions', { count: outcome.sharedSessions })}</li>
        )}
      </ul>
      <Button onClick={onChange}>{t('merging:summary.change')}</Button>
    </section>
  );
}
