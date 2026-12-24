import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DecisionKind,
  NewDecision,
  type PossibleDecisions,
  referencesFor,
  SPECIAL_REGULAR_YEARS,
} from '@wbssms/shared/decisions';
import { Status } from '@wbssms/shared/standing';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiFailure, command } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { peopleKey, useSectionNames } from '../people/people.ts';
import { possibleDecisionsQuery } from './membership.ts';
import styles from './membership.module.css';

interface Props {
  personId: string;
  onDone: (message: string | undefined) => void;
}

/** Lets an HR Head record what was decided on paper. Offers only what can follow on the chosen day. */
export function DecisionForm({ personId, onDone }: Props) {
  const { t } = useTranslation();
  const { today } = useDates();
  const [recorded, setRecorded] = useState(0);
  // Whether this user may decide about this person does not depend on the day.
  const { data, error, refetch } = useQuery(possibleDecisionsQuery(personId, today));
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return null;
  if (data.blockedBy) return <p>{t(`membership:decisions.blocked.${data.blockedBy}`)}</p>;
  return (
    <Fields
      // A new form, and so an empty and closed one, after each decision.
      key={recorded}
      personId={personId}
      onDone={(message) => {
        onDone(message);
        if (message) setRecorded((count) => count + 1);
      }}
    />
  );
}

/** A Status, `special_regular` or `section`: each needs other details. */
type Choice = Status | 'special_regular' | 'section';

const choicesIn = ({ statuses, categories, sections }: PossibleDecisions): Choice[] => [
  ...Status.options.filter((status) => statuses.includes(status)),
  ...(categories.includes('special_regular') ? (['special_regular'] as const) : []),
  ...(sections.length > 0 ? (['section'] as const) : []),
];

const kindOf = (choice: Choice): DecisionKind => {
  if (choice === 'section') return 'section';
  return choice === 'special_regular' ? 'category' : 'status';
};

/** With a last day, after which the Member is Active again. */
const mayEnd = ['on_leave', 'suspended', 'probation'] as const;
type MayEnd = (typeof mayEnd)[number];

const dateIn = (value: DateFieldValue) => (value === 'invalid' ? value : value?.date);

function Fields({ personId, onDone }: Props) {
  const { t } = useTranslation();
  const { today, showDate } = useDates();
  const sectionName = useSectionNames();
  const settingName = useSettingNames();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [startsOn, setStartsOn] = useState<DateFieldValue>({ date: today, precision: 'day' });
  const [endsOn, setEndsOn] = useState<DateFieldValue>();
  const [chosen, setChosen] = useState('');
  const [reasonId, setReasonId] = useState('');
  const day = startsOn && startsOn !== 'invalid' ? startsOn.date : undefined;
  const possible = useQuery({
    ...possibleDecisionsQuery(personId, day ?? today),
    enabled: day !== undefined,
  });
  const lists = useQuery(listsQuery);
  const { isWrong, check, setWrong } = useWrongFields(form);
  const record = useMutation({
    mutationFn: (decision: NewDecision) =>
      command('POST', `/people/${personId}/decisions`, decision),
    onSuccess: () => {
      onDone(t('membership:decisions.done'));
      return queryClient.invalidateQueries({ queryKey: peopleKey });
    },
    onError: (error) => {
      if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
    },
  });

  const { data } = possible;
  const choices = data ? choicesIn(data) : [];
  // On another day, what was chosen may not be possible any more.
  const choice = choices.find((candidate) => candidate === chosen);
  const kind = choice && kindOf(choice);
  const replaced = kind && data?.replaces[kind];
  const reasons = lists.data?.lists.termination_reasons ?? [];
  const references =
    choice === 'terminated'
      ? referencesFor(reasons.find(({ id }) => id === reasonId)?.code)
      : (['decisionReference'] as const);
  const needsReference =
    choice === 'suspended' ||
    choice === 'probation' ||
    (choice === 'terminated' && reasonId !== '' && references.length > 0);

  const text = (
    field: 'reason' | 'decisionReference' | 'letterReference',
    { hint, error }: { hint: string; error: string },
  ) => (
    <TextField
      key={field}
      label={t(`membership:fields.${field}`)}
      name={field}
      autoComplete="off"
      hint={hint}
      error={isWrong(field) ? error : undefined}
    />
  );
  const optional = (needed: boolean, hint: string) =>
    needed ? hint : t('membership:decisions.optional', { hint });

  return (
    <PartForm
      title={t('membership:decisions.title')}
      submit={t('membership:decisions.submit')}
      busy={record.isPending}
      error={record.error}
      form={form}
      onSubmit={(current) => {
        onDone(undefined);
        const decision = check(
          NewDecision,
          readInputs(current, {
            kind,
            ...(kind === 'status' && { status: choice }),
            ...(kind === 'category' && { category: choice }),
            startsOn: dateIn(startsOn),
            ...(endsOn && mayEnd.includes(choice as MayEnd) && { endsOn: dateIn(endsOn) }),
          }),
        );
        if (decision) record.mutate(decision);
      }}
    >
      <p>{t('membership:decisions.explanation')}</p>
      <DateField
        label={t('membership:fields.startsOn')}
        defaultValue={{ date: today, precision: 'day' }}
        onChange={setStartsOn}
        hint={t('membership:decisions.startsOnHint')}
        error={isWrong('startsOn') ? t('membership:decisions.startsOnMissing') : undefined}
      />
      {possible.error && <Failure error={possible.error} onRetry={() => void possible.refetch()} />}
      {data && day && <Notes possible={data} day={day} />}
      <SelectField
        label={t('membership:decisions.which')}
        name=""
        emptyOption={t('people:form.choose')}
        options={choices.map((value) => ({
          value,
          label: t(`membership:decisions.choices.${value}`),
        }))}
        value={choice ?? ''}
        onChange={(event) => setChosen(event.target.value)}
        hint={choice && t(`membership:decisions.meaning.${choice}`)}
        error={!choice && isWrong('kind') ? t('membership:decisions.whichMissing') : undefined}
      />
      {replaced && <p>{t('membership:decisions.replaces', { date: showDate(replaced) })}</p>}
      {choice === 'section' && (
        <SelectField
          label={t('membership:decisions.section')}
          name="sectionId"
          emptyOption={t('people:form.choose')}
          options={data!.sections.map((id) => ({ value: id, label: sectionName(id) }))}
          error={isWrong('sectionId') ? t('membership:decisions.sectionMissing') : undefined}
        />
      )}
      {mayEnd.includes(choice as MayEnd) && (
        <DateField
          key={choice}
          label={t('membership:fields.endsOn')}
          onChange={setEndsOn}
          hint={t(`membership:decisions.endsOnHint.${choice as MayEnd}`)}
          error={isWrong('endsOn') ? t('membership:decisions.endsOnWrong') : undefined}
        />
      )}
      {choice === 'terminated' && (
        <>
          {lists.error && <Failure error={lists.error} onRetry={() => void lists.refetch()} />}
          <SelectField
            label={t('membership:fields.terminationReasonId')}
            name="terminationReasonId"
            emptyOption={t('people:form.choose')}
            options={reasons
              .filter(({ retired }) => !retired)
              .map((item) => ({
                value: item.id,
                label: settingName('items.termination_reasons', item),
              }))}
            value={reasonId}
            onChange={(event) => setReasonId(event.target.value)}
            error={
              isWrong('terminationReasonId')
                ? t('membership:decisions.terminationReasonMissing')
                : undefined
            }
          />
        </>
      )}
      {choice && (
        <div className={styles.fields}>
          {text('reason', {
            hint: optional(choice === 'suspended', t('membership:decisions.reasonHint')),
            error: t('membership:decisions.reasonWrong'),
          })}
          {text('decisionReference', {
            hint: optional(needsReference, t('membership:form.referenceHint')),
            error: t('membership:form.textMissing'),
          })}
          {references.some((field) => field === 'letterReference') &&
            text('letterReference', {
              hint: t('membership:form.referenceHint'),
              error: t('membership:form.textMissing'),
            })}
        </div>
      )}
    </PartForm>
  );
}

/** Why something is not offered on this day. */
function Notes({ possible, day }: { possible: PossibleDecisions; day: string }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const { earliest, regularYears } = possible;
  return (
    <>
      {DecisionKind.options.map((kind) => {
        const first = earliest[kind];
        return (
          first &&
          day < first && (
            <p key={kind}>
              {t(`membership:decisions.earliest.${kind}`, { date: showDate(first) })}
            </p>
          )
        );
      })}
      {regularYears !== null && (
        <p>
          {t('membership:decisions.regularYears', {
            count: regularYears,
            needed: SPECIAL_REGULAR_YEARS,
          })}
        </p>
      )}
    </>
  );
}
