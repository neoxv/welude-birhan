import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IsoDate } from '@wbssms/shared/calendar';
import type { FiledForm, FormType, Membership } from '@wbssms/shared/membership';
import {
  CorrectionKind,
  MembershipCorrection,
  type PossibleCorrections,
  PreviewOfCorrection,
} from '@wbssms/shared/membership-corrections';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiFailure, command, request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { type Draft, type IsWrong, readInputs, useWrongFields } from '../../form.ts';
import { CheckField } from '../../ui/check-field.tsx';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { Question } from '../../ui/question.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { peopleKey } from '../people/people.ts';
import { FormFields, readFormFields, typeIn, useFormOptions } from './form-fields.tsx';
import { possibleCorrectionsQuery } from './membership.ts';

type RegularYears = PreviewOfCorrection['regularYears'];
interface ToRecord {
  correction: MembershipCorrection;
  /** What the user was told would become of the years as a Regular Member, and agreed to. */
  agreed: RegularYears | undefined;
}

interface Props {
  personId: string;
  membership: Membership;
  onDone: (message: string | undefined) => void;
}

/** Lets an HR Head put right what was copied wrongly from the papers of a Membership. */
export function CorrectionForm({ personId, membership, onDone }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [corrected, setCorrected] = useState(0);
  const { data, error, refetch } = useQuery(possibleCorrectionsQuery(personId));
  const correct = useMutation({
    /** Records nothing and gives the years if they would change and nobody has agreed to that. */
    mutationFn: async ({ correction, agreed }: ToRecord): Promise<RegularYears | undefined> => {
      const path = `/people/${personId}/membership/corrections`;
      if (correction.kind !== 'paper_id') {
        const preview = await request(PreviewOfCorrection, 'POST', `${path}/preview`, correction);
        const years = preview.regularYears;
        const isAgreed = agreed?.old === years.old && agreed.new === years.new;
        if (years.old !== years.new && !isAgreed) return years;
      }
      await command('POST', path, correction);
    },
    onSuccess: async (asks) => {
      if (asks) return;
      onDone(t('membership:corrections.done'));
      await queryClient.invalidateQueries({ queryKey: peopleKey });
      // A new form, and so an empty and closed one.
      setCorrected((count) => count + 1);
    },
  });
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  // Why nothing can be done here stands with the decisions.
  if (!data || data.kinds.length === 0) return null;
  return (
    <Fields
      key={corrected}
      possible={data}
      membership={membership}
      correct={correct}
      {...{ onDone }}
    />
  );
}

interface FieldsProps {
  possible: PossibleCorrections;
  membership: Membership;
  correct: {
    mutate: (
      toRecord: ToRecord,
      options: {
        onSuccess: (asks: RegularYears | undefined) => void;
        onError: (error: Error) => void;
      },
    ) => void;
    isPending: boolean;
    error: Error | null;
  };
  onDone: Props['onDone'];
}

function Fields({ possible, membership, correct, onDone }: FieldsProps) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check, setWrong } = useWrongFields(form);
  const [kind, setKind] = useState<CorrectionKind>();
  const [days, setDays] = useState<Record<string, DateFieldValue>>({
    joinedOn: { date: membership.joinedOn, precision: 'day' },
    regularSince: possible.regularSince
      ? { date: possible.regularSince, precision: 'day' }
      : undefined,
  });
  const wasFromTheStart = possible.regularSince === membership.joinedOn;
  const [isFromTheStart, setIsFromTheStart] = useState(wasFromTheStart);
  const [asked, setAsked] = useState<RegularYears>();
  const forms = membership.forms ?? [];
  const isInUse =
    correct.error instanceof ApiFailure && correct.error.code === 'membership.paper_id_in_use';

  const day = (field: 'joinedOn' | 'regularSince', onRecord: IsoDate, hint: string) => (
    <DateField
      label={t(`membership:fields.${field}`)}
      defaultValue={{ date: onRecord, precision: 'day' }}
      onChange={(value) => setDays((now) => ({ ...now, [field]: value }))}
      hint={hint}
      error={isWrong(field) ? t('membership:corrections.dayMissing') : undefined}
    />
  );
  const submit = (filled: HTMLFormElement, agreed?: RegularYears) => {
    onDone(undefined);
    // Left out, it goes with the day of joining. The day on record would make them something else
    // before it.
    const said = isFromTheStart ? { ...days, regularSince: undefined } : days;
    const correction = check(MembershipCorrection, draftOf(kind, readInputs(filled, {}), said));
    if (!correction) return;
    correct.mutate(
      { correction, agreed },
      {
        onSuccess: setAsked,
        onError: (error) => {
          setAsked(undefined);
          if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
        },
      },
    );
  };

  const fields: Record<CorrectionKind, () => ReactNode> = {
    paper_id: () => (
      <>
        <TextField
          label={t('membership:fields.oldPaperId')}
          name="oldPaperId"
          autoComplete="off"
          defaultValue={membership.oldPaperId ?? ''}
          hint={t('membership:corrections.paperIdHint')}
          error={
            isWrong('oldPaperId')
              ? t(isInUse ? 'membership:corrections.isInUse' : 'membership:form.textMissing')
              : undefined
          }
        />
        {isInUse && (
          <CheckField label={t('membership:corrections.isShared')} name="isShared" value="true" />
        )}
      </>
    ),
    dates: () => (
      <>
        {possible.laterMembershipFrom && (
          <p>
            {t('membership:corrections.laterMembership', {
              date: showDate(possible.laterMembershipFrom),
            })}
          </p>
        )}
        {day('joinedOn', membership.joinedOn, t('membership:corrections.dayHint'))}
        {wasFromTheStart && (
          <CheckField
            label={t('membership:corrections.fromTheStart')}
            hint={t('membership:corrections.fromTheStartHint')}
            checked={isFromTheStart}
            onChange={(event) => setIsFromTheStart(event.target.checked)}
          />
        )}
        {possible.regularSince &&
          !isFromTheStart &&
          day('regularSince', possible.regularSince, t('membership:corrections.regularSinceHint'))}
      </>
    ),
    form: () => <CorrectedFormFields possible={possible} forms={forms} isWrong={isWrong} />,
    taking_back: () =>
      possible.takesBack && (
        <p>
          {t('membership:corrections.takesBack', {
            category: t(`membership:categories.${possible.takesBack.category}`),
            becomes: t(`membership:categories.${possible.takesBack.becomes}`),
          })}
        </p>
      ),
  };

  return (
    <PartForm
      title={t('membership:corrections.title')}
      submit={t('membership:corrections.submit')}
      busy={correct.isPending}
      error={correct.error}
      form={form}
      onSubmit={(filled) => submit(filled)}
    >
      <p>{t('membership:corrections.explanation')}</p>
      <SelectField
        label={t('membership:corrections.which')}
        name=""
        emptyOption={t('people:form.choose')}
        options={possible.kinds.map((value) => ({
          value,
          label: t(`membership:corrections.kinds.${value}`),
        }))}
        value={kind ?? ''}
        onChange={(event) => {
          setKind(CorrectionKind.safeParse(event.target.value).data);
          setAsked(undefined);
        }}
        error={!kind && isWrong('kind') ? t('membership:corrections.whichMissing') : undefined}
      />
      {kind && (
        <>
          {fields[kind]()}
          <TextField
            label={t('membership:fields.reason')}
            name="reason"
            autoComplete="off"
            hint={t('membership:corrections.reasonHint')}
            error={isWrong('reason') ? t('membership:decisions.reasonWrong') : undefined}
          />
          {asked && (
            <Question
              title={t('membership:corrections.yearsChange')}
              confirm={t('membership:corrections.confirmYears')}
              asked={asked}
              busy={correct.isPending}
              onConfirm={() => form.current && submit(form.current, asked)}
            >
              {t('membership:corrections.years', { old: asked.old, new: asked.new })}
            </Question>
          )}
        </>
      )}
    </PartForm>
  );
}

/** What was filled in, in the shape of the contract. */
function draftOf(
  kind: CorrectionKind | undefined,
  typed: Draft,
  days: Record<string, DateFieldValue>,
): Draft {
  const dayOf = (field: string) => {
    const value = days[field];
    return value === 'invalid' ? value : value?.date;
  };
  if (kind === 'paper_id') {
    return { oldPaperId: null, ...typed, kind, isShared: typed['isShared'] === 'true' };
  }
  if (kind === 'dates') {
    return { ...typed, kind, joinedOn: dayOf('joinedOn'), regularSince: dayOf('regularSince') };
  }
  // A box that is left empty says that there is no proof.
  const form = { completionVerified: false, ...readFormFields(typed['form'] as Draft) };
  return kind === 'form' ? { ...typed, kind, form } : { ...typed, kind };
}

/** Which Form was wrong, and what it says. */
function CorrectedFormFields({
  possible,
  forms,
  isWrong,
}: {
  possible: PossibleCorrections;
  forms: FiledForm[];
  isWrong: IsWrong;
}) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const counting = forms.filter(({ id }) => possible.forms.some((form) => form.id === id));
  const [formId, setFormId] = useState(counting[0]?.id ?? '');
  const [type, setType] = useState<FormType>();
  const filed = counting.find(({ id }) => id === formId);
  const types = useFormOptions(possible.forms.find(({ id }) => id === formId)?.types ?? []);
  if (!filed) return null;
  const chosen = type ?? filed.type;
  return (
    <>
      {counting.length > 1 ? (
        <SelectField
          label={t('membership:corrections.form')}
          name="formId"
          options={counting.map(({ id, type: of, filedOn }) => ({
            value: id,
            label: t('membership:corrections.formOf', {
              form: t(`membership:forms.${of}`),
              date: showDate(filedOn),
            }),
          }))}
          value={formId}
          onChange={(event) => {
            setFormId(event.target.value);
            setType(undefined);
          }}
        />
      ) : (
        <input type="hidden" name="formId" value={formId} />
      )}
      {types.length > 1 && (
        <SelectField
          label={t('membership:corrections.type')}
          name=""
          options={types}
          value={chosen}
          onChange={(event) => setType(typeIn(event.target.value))}
          hint={t('membership:corrections.typeHint')}
        />
      )}
      <FormFields
        key={`${formId} ${chosen}`}
        type={chosen}
        prefix="form."
        isWrong={isWrong}
        filed={filed}
      />
    </>
  );
}
