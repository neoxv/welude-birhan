import { useQuery } from '@tanstack/react-query';
import { type Family, GivenConsent, NewFamilyTie } from '@wbssms/shared/family';
import { isMinor } from '@wbssms/shared/calendar';
import { fullName, type PersonProfile } from '@wbssms/shared/people';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { command } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { Phone } from '../../ui/phone.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { Table } from '../../ui/table.tsx';
import { DuplicateQuestion, OnlyOwnSections } from '../duplicates/duplicate-question.tsx';
import { newcomerOfRelative, undecidedIn } from '../duplicates/duplicates.ts';
import { useAccess } from '../identity/session.ts';
import { ConsentFields } from './consent-fields.tsx';
import { familyQuery, useFamilyChange } from './family.ts';
import styles from './family.module.css';
import { RelativeFields } from './relative-fields.tsx';

type Relative = Family['relatives'][number];
type Tie = Family['dependants'][number];

/** Relatives, those whom the person looks after, and the consent of guardians. */
export function FamilyTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const { today } = useDates();
  const access = useAccess();
  const { data, error, refetch } = useQuery(familyQuery(person.id));
  const [done, setDone] = useState<string>();
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;

  const mayEdit = access.may('personal_details.edit', person);
  const needsConsent = isMinor(person.personal?.birthDate ?? null, today);
  // Once the family has changed, what was typed or refused before is no longer about it.
  const version = data.relatives.map(({ id }) => id).join();
  return (
    <>
      <Notice>{done}</Notice>
      <Relatives
        key={`relatives ${version}`}
        person={person}
        relatives={data.relatives}
        mayEdit={mayEdit}
        onDone={setDone}
      />
      {mayEdit && <AddRelative key={`add ${version}`} personId={person.id} onDone={setDone} />}
      {data.dependants.length > 0 && <Dependants dependants={data.dependants} />}
      {(needsConsent || data.consents.length > 0) && (
        <Consents
          key={data.consents.length}
          person={person}
          family={data}
          mayEdit={mayEdit && needsConsent}
          onDone={setDone}
        />
      )}
    </>
  );
}

/** Someone's name, which leads to their profile if the user may open it. */
const Name = ({ tie }: { tie: Tie }) =>
  tie.personId ? <Link to={`/members/${tie.personId}`}>{fullName(tie)}</Link> : fullName(tie);

function useRelationshipName(): (tie: Tie) => string {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const { data } = useQuery(listsQuery);
  return ({ relationshipId, isPrimaryGuardian }) => {
    const item = data?.lists.relationships.find(({ id }) => id === relationshipId);
    const name = item ? nameOf('items.relationships', item) : '';
    if (!isPrimaryGuardian) return name;
    const primary = t('family:primaryGuardian');
    return item?.code === 'guardian' ? primary : `${name} (${primary})`;
  };
}

interface RelativesProps {
  person: PersonProfile;
  relatives: Relative[];
  mayEdit: boolean;
  onDone: (message: string | undefined) => void;
}

function Relatives({ person, relatives, mayEdit, onDone }: RelativesProps) {
  const { t } = useTranslation();
  const relationshipName = useRelationshipName();
  const change = useFamilyChange(
    ({ method, path }: { method: 'PUT' | 'DELETE'; path: string; message: string }) =>
      command(method, `/people/${person.id}/family/${path}`),
    ({ message }) => onDone(message),
  );
  const press = (method: 'PUT' | 'DELETE', path: string, message: string) => {
    onDone(undefined);
    change.mutate({ method, path, message });
  };

  return (
    <section className={styles.part}>
      <h2>{t('family:relatives')}</h2>
      {change.error && <Failure error={change.error} />}
      {relatives.length === 0 ? (
        <p>{t('family:noRelatives')}</p>
      ) : (
        <Table
          name={t('family:relatives')}
          rows={relatives}
          rowKey={({ id }) => id}
          columns={[
            { label: t('people:fields.name'), cell: (tie) => <Name tie={tie} /> },
            { label: t('family:relationship'), cell: relationshipName },
            {
              label: t('family:phones'),
              cell: ({ phones }) => phones?.map((phone) => <Phone key={phone} number={phone} />),
            },
            ...(mayEdit
              ? [
                  {
                    label: t('family:change'),
                    cell: (tie: Relative) => (
                      <div className={styles.actions}>
                        {!tie.isPrimaryGuardian && (
                          <Button
                            busy={change.isPending}
                            aria-label={t('family:makePrimaryName', { name: fullName(tie) })}
                            onClick={() =>
                              press('PUT', `${tie.id}/primary-guardian`, t('family:done.primary'))
                            }
                          >
                            {t('family:makePrimary')}
                          </Button>
                        )}
                        <Button
                          busy={change.isPending}
                          aria-label={t('family:removeName', { name: fullName(tie) })}
                          onClick={() => press('DELETE', tie.id, t('family:done.removed'))}
                        >
                          {t('family:remove')}
                        </Button>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
    </section>
  );
}

function Dependants({ dependants }: { dependants: Tie[] }) {
  const { t } = useTranslation();
  const relationshipName = useRelationshipName();
  return (
    <section className={styles.part}>
      <h2>{t('family:dependants')}</h2>
      <p>{t('family:dependantsHint')}</p>
      <Table
        name={t('family:dependants')}
        rows={dependants}
        rowKey={({ id }) => id}
        columns={[
          { label: t('people:fields.name'), cell: (tie) => <Name tie={tie} /> },
          { label: t('family:isTo'), cell: relationshipName },
        ]}
      />
    </section>
  );
}

interface ChangeProps {
  personId: string;
  onDone: (message: string | undefined) => void;
}

function AddRelative({ personId, onDone }: ChangeProps) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const [isPrimaryGuardian, setIsPrimaryGuardian] = useState(false);
  const { isWrong, check } = useWrongFields(form);
  /** What was sent, while the officer decides whom the relative may be. */
  const [undecided, setUndecided] = useState<NewFamilyTie>();
  const [asked, setAsked] = useState(0);
  const add = useFamilyChange(
    (tie: NewFamilyTie) => command('POST', `/people/${personId}/family`, tie),
    () => onDone(t('family:done.added')),
  );

  const save = (tie: NewFamilyTie) =>
    add.mutate(tie, {
      onError: (error) => {
        setUndecided(undecidedIn(error) && tie);
        setAsked((before) => before + 1);
      },
    });
  const back = () => {
    setUndecided(undefined);
    add.reset();
    requestAnimationFrame(() => form.current?.querySelector('input')?.focus());
  };

  const relative = undecided?.relative;
  return (
    <>
      {relative?.kind === 'new' && (
        <DuplicateQuestion
          key={asked}
          asked={asked}
          title={t('duplicates:titleRelative')}
          newcomer={newcomerOfRelative(relative)}
          busy={add.isPending || add.isSuccess}
          onNotDuplicate={(notDuplicateOf) =>
            save({ ...undecided!, relative: { ...relative, notDuplicateOf } })
          }
          onSamePerson={({ id }) => save({ ...undecided!, relative: { kind: 'existing', id } })}
          onBack={back}
        />
      )}
      <PartForm
        hidden={!!undecided}
        title={t('family:add.title')}
        submit={t('family:add.submit')}
        busy={add.isPending}
        error={add.error}
        form={form}
        onSubmit={(current) => {
          onDone(undefined);
          const tie = check(NewFamilyTie, { ...readInputs(current, {}), isPrimaryGuardian });
          if (tie) save(tie);
        }}
      >
        <OnlyOwnSections />
        <RelativeFields prefix="" isWrong={isWrong} />
        <div>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={isPrimaryGuardian}
              aria-describedby="primary-guardian-hint"
              onChange={(event) => setIsPrimaryGuardian(event.target.checked)}
            />
            {t('family:add.primary')}
          </label>
          <p id="primary-guardian-hint">{t('family:add.primaryHint')}</p>
        </div>
      </PartForm>
    </>
  );
}

interface ConsentsProps {
  person: PersonProfile;
  family: Family;
  mayEdit: boolean;
  onDone: ChangeProps['onDone'];
}

function Consents({ person, family, mayEdit, onDone }: ConsentsProps) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const record = useFamilyChange(
    (given: GivenConsent) => command('POST', `/people/${person.id}/consents`, given),
    () => onDone(t('family:done.consent')),
  );
  const possible = family.relatives.filter(({ isResponsible }) => isResponsible);

  return (
    <section className={styles.part}>
      <h2>{t('family:consent.title')}</h2>
      {family.consents.length === 0 ? (
        <p>{t('family:consent.none')}</p>
      ) : (
        <Table
          name={t('family:consent.title')}
          rows={family.consents}
          rowKey={({ id }) => id}
          columns={[
            { label: t('family:consent.by'), cell: ({ givenBy }) => fullName(givenBy) },
            { label: t('family:consent.givenOn'), cell: ({ givenOn }) => showDate(givenOn) },
            {
              label: t('family:consent.method'),
              cell: ({ method }) => t(`family:methods.${method}`),
            },
          ]}
        />
      )}
      {mayEdit && possible.length > 0 && (
        <PartForm
          title={t('family:consent.add')}
          submit={t('family:consent.submit')}
          busy={record.isPending}
          error={record.error}
          form={form}
          onSubmit={(current) => {
            onDone(undefined);
            const given = check(GivenConsent, readInputs(current, {}));
            if (given) record.mutate(given);
          }}
        >
          <SelectField
            label={t('family:consent.by')}
            name="tieId"
            emptyOption={t('people:form.choose')}
            options={possible.map((tie) => ({ value: tie.id, label: fullName(tie) }))}
            error={isWrong('tieId') ? t('family:consent.byMissing') : undefined}
          />
          <ConsentFields prefix="" isWrong={isWrong} />
        </PartForm>
      )}
    </section>
  );
}
