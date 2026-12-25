import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type FiledForm,
  Form,
  FormAccepted,
  type FormType,
  type Membership,
} from '@wbssms/shared/membership';
import type { PersonProfile } from '@wbssms/shared/people';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiFailure, request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { peopleKey } from '../people/people.ts';
import { Recorded } from '../people/profile/recorded.tsx';
import { CorrectionForm } from './correction-form.tsx';
import { DecisionForm } from './decision-form.tsx';
import { DepartureForm } from './departure-form.tsx';
import { FormFields, readFormFields, typeIn, useFormOptions } from './form-fields.tsx';
import { membershipQuery } from './membership.ts';
import styles from './membership.module.css';
import { TimelineTable } from './timeline.tsx';

/** The Membership, the Forms behind it, and the way to file another. */
export function MembershipTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const access = useAccess();
  const { data, error, refetch } = useQuery(membershipQuery(person.id));
  const [done, setDone] = useState<string>();
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;

  const { membership, canFile, isOwn } = data;
  return (
    <>
      <Notice>{done}</Notice>
      {membership ? <Standing membership={membership} /> : <p>{t('membership:notYet')}</p>}
      {access.may('decisions.record', person) && (
        <DecisionForm key={`decide ${person.id}`} personId={person.id} onDone={setDone} />
      )}
      {membership && access.may('memberships.correct', person) && (
        <CorrectionForm
          key={`correct ${person.id}`}
          personId={person.id}
          {...{ membership }}
          onDone={setDone}
        />
      )}
      {!isOwn &&
        (person.isLearner || person.isFormerLearner) &&
        access.may('departures.record', person) && (
          <DepartureForm key={`depart ${person.id}`} person={person} onDone={setDone} />
        )}
      {canFile.length > 0 ? (
        // Once a Form is filed, what was typed or refused before is no longer about this person.
        <FileForm key={canFile.join()} personId={person.id} types={canFile} onDone={setDone} />
      ) : (
        access.may('people.register', person) && (
          <p>
            {t(
              isOwn
                ? 'membership:file.own'
                : person.isFormerLearner
                  ? 'membership:errors.learner_has_left'
                  : 'membership:file.none',
            )}
          </p>
        )
      )}
      <TimelineTable personId={person.id} />
      {membership?.forms && <Filed forms={membership.forms} />}
    </>
  );
}

function Standing({ membership }: { membership: Membership }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const { category, status, statusUntil, probationEndsOn } = membership;
  const statusName = t(`membership:statuses.${status}`);

  return (
    <Facts
      framed
      facts={[
        [t('membership:fields.memberNumber'), membership.memberNumber],
        [t('membership:fields.joinedOn'), showDate(membership.joinedOn)],
        [
          t('membership:fields.category'),
          t('membership:since', {
            standing: t(`membership:categories.${category}`),
            date: showDate(membership.categorySince),
          }),
        ],
        [
          t('membership:fields.status'),
          statusUntil
            ? t('membership:sinceUntil', {
                standing: statusName,
                from: showDate(membership.statusSince),
                to: showDate(statusUntil),
              })
            : t('membership:since', {
                standing: statusName,
                date: showDate(membership.statusSince),
              }),
        ],
        // Without an end of the Status, the Permanent Form is still to come.
        probationEndsOn &&
          !statusUntil && [
            t('membership:fields.probationEndsOn'),
            t('membership:stillPermanentForm', { date: showDate(probationEndsOn) }),
          ],
        [t('membership:fields.oldPaperId'), <Recorded>{membership.oldPaperId}</Recorded>],
      ]}
    />
  );
}

interface FileFormProps {
  personId: string;
  types: FormType[];
  onDone: (message: string | undefined) => void;
}

function FileForm({ personId, types, onDone }: FileFormProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [type, setType] = useState<FormType | undefined>(types.length === 1 ? types[0] : undefined);
  const options = useFormOptions(types);
  const { isWrong, check, setWrong } = useWrongFields(form);
  const file = useMutation({
    mutationFn: (filed: Form) => request(FormAccepted, 'POST', `/people/${personId}/forms`, filed),
    onSuccess: ({ memberNumber }) => {
      onDone(t('membership:file.done', { memberNumber }));
      return queryClient.invalidateQueries({ queryKey: peopleKey });
    },
    onError: (error) => {
      if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
    },
  });

  return (
    <PartForm
      title={t('membership:file.title')}
      submit={t('membership:file.submit')}
      busy={file.isPending}
      error={file.error}
      form={form}
      onSubmit={(current) => {
        onDone(undefined);
        const filed = check(Form, readFormFields(readInputs(current, {})));
        if (filed) file.mutate(filed);
      }}
    >
      <SelectField
        label={t('membership:form.which')}
        name=""
        emptyOption={t('people:form.choose')}
        options={options}
        value={type ?? ''}
        onChange={(event) => setType(typeIn(event.target.value))}
        error={!type && isWrong('type') ? t('membership:form.whichMissing') : undefined}
      />
      {type && (
        <>
          <p>{t(`membership:rules.${type}`)}</p>
          <FormFields key={type} type={type} prefix="" isWrong={isWrong} />
        </>
      )}
    </PartForm>
  );
}

function Filed({ forms }: { forms: FiledForm[] }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const said = (form: FiledForm) =>
    (['formerSchool', 'letterReference', 'churchEducation', 'decisionReference'] as const).flatMap(
      (field) => {
        const value = form[field];
        return value
          ? [t('membership:said', { field: t(`membership:fields.${field}`), value })]
          : [];
      },
    );
  return (
    <section className={styles.part}>
      <h2>{t('membership:filed')}</h2>
      <Table
        name={t('membership:filed')}
        stacked
        rows={forms}
        rowKey={({ id }) => id}
        columns={[
          { label: t('membership:whichForm'), cell: ({ type }) => t(`membership:forms.${type}`) },
          { label: t('membership:fields.filedOn'), cell: ({ filedOn }) => showDate(filedOn) },
          {
            label: t('membership:evidence'),
            cell: (form) => (
              <>
                {form.completionVerified !== null && (
                  <div>
                    {t(form.completionVerified ? 'membership:verified' : 'membership:notVerified')}
                  </div>
                )}
                {said(form).map((text) => (
                  <div key={text}>{text}</div>
                ))}
              </>
            ),
          },
        ]}
      />
    </section>
  );
}
