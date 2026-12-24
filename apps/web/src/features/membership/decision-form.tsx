import { useQuery } from '@tanstack/react-query';
import { daysAfter } from '@wbssms/shared/calendar';
import {
  DecisionKind,
  type NewDecision,
  type PossibleDecisions,
  referencesFor,
  SPECIAL_REGULAR_YEARS,
} from '@wbssms/shared/decisions';
import { Status } from '@wbssms/shared/standing';
import { Fragment, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import type { Fact } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useSectionNames } from '../people/people.ts';
import { CallOffForm } from './call-off-form.tsx';
import { DecisionSteps, EndsSpecialRegular } from './decision-steps.tsx';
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
  const { planned } = data;
  const finish = (message: string | undefined) => {
    onDone(message);
    if (message) setRecorded((count) => count + 1);
  };
  return (
    // New forms, and so empty and closed ones, after each decision.
    <Fragment key={recorded}>
      <Fields personId={personId} onDone={finish} />
      {planned.length > 0 && (
        <CallOffForm
          key={planned.map(({ id }) => id).join()}
          {...{ personId, planned }}
          onDone={finish}
        />
      )}
    </Fragment>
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
  const wrongFields = useWrongFields(form);
  const { isWrong } = wrongFields;

  const { data } = possible;
  const choices = data ? choicesIn(data) : [];
  const choice = choices.find((candidate) => candidate === chosen);
  /** The fields of a choice are gone with it, and so must be what was typed there. */
  const choose = (value: string) => {
    setChosen(value);
    setEndsOn(undefined);
    setReasonId('');
  };
  // On another day, what was chosen may not be possible any more.
  if (chosen && !choice) choose('');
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

  const effects = (
    <>
      {replaced && <p>{t('membership:decisions.replaces', { date: showDate(replaced) })}</p>}
      {choice === 'terminated' && data?.takesBackTurning18 && (
        <p>
          {t('membership:decisions.takesBackTurning18', {
            date: showDate(data.takesBackTurning18),
          })}
        </p>
      )}
      {data?.endsSpecialRegular.some((status) => status === choice) && <EndsSpecialRegular />}
    </>
  );
  const facts = (decision: NewDecision): Fact[] => {
    if (decision.kind === 'calling_off') return [];
    const none = t('membership:decisions.summary.none');
    const said: Fact[] = [
      [t('membership:decisions.which'), choice && t(`membership:decisions.choices.${choice}`)],
      [t('membership:fields.startsOn'), showDate(decision.startsOn)],
    ];
    if (decision.kind === 'section') {
      said.push([t('membership:decisions.section'), sectionName(decision.sectionId)]);
    }
    if ('endsOn' in decision) {
      const { endsOn: last, status } = decision;
      said.push([
        t('membership:fields.endsOn'),
        last ? showDate(last) : t('membership:decisions.summary.noEnd'),
      ]);
      if (status === 'probation' && data?.category === 'candidate') {
        said.push([
          t('membership:decisions.summary.afterwards'),
          t('membership:decisions.summary.untilForm'),
        ]);
      } else if (last) {
        const date = showDate(daysAfter(last, 1));
        said.push([
          t('membership:decisions.summary.afterwards'),
          t('membership:decisions.summary.activeFrom', { date }),
        ]);
      }
    }
    if ('terminationReasonId' in decision) {
      const why = reasons.find(({ id }) => id === decision.terminationReasonId);
      said.push([
        t('membership:fields.terminationReasonId'),
        why && settingName('items.termination_reasons', why),
      ]);
    }
    said.push(
      [t('membership:fields.reason'), decision.reason ?? none],
      [t('membership:fields.decisionReference'), decision.decisionReference ?? none],
    );
    if ('letterReference' in decision && references.length > 1) {
      said.push([t('membership:fields.letterReference'), decision.letterReference ?? none]);
    }
    return said;
  };

  return (
    <DecisionSteps
      title={t('membership:decisions.title')}
      submit={t('membership:decisions.submit')}
      done={t('membership:decisions.done')}
      personId={personId}
      form={form}
      wrongFields={wrongFields}
      // What another day would replace is not known yet.
      isLoading={possible.isPlaceholderData}
      read={(current) =>
        readInputs(current, {
          kind,
          ...(kind === 'status' && { status: choice }),
          ...(kind === 'category' && { category: choice }),
          startsOn: dateIn(startsOn),
          ...(endsOn && { endsOn: dateIn(endsOn) }),
        })
      }
      missing={(decision) =>
        'terminationReasonId' in decision ? references.filter((field) => !decision[field]) : []
      }
      facts={facts}
      effects={effects}
      onDone={onDone}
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
        onChange={(event) => choose(event.target.value)}
        hint={choice && t(`membership:decisions.meaning.${choice}`)}
        error={!choice && isWrong('kind') ? t('membership:decisions.whichMissing') : undefined}
      />
      {effects}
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
    </DecisionSteps>
  );
}

/** Why something is not offered on this day. */
function Notes({ possible, day }: { possible: PossibleDecisions; day: string }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const { earliest, earliestTermination, regularYears } = possible;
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
      {earliest.status &&
        earliestTermination &&
        day >= earliest.status &&
        day < earliestTermination && (
          <p>
            {t('membership:decisions.earliestTermination', {
              date: showDate(earliestTermination),
            })}
          </p>
        )}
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
