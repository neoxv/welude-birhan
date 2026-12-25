import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isMinor, type RecordedDate } from '@wbssms/shared/calendar';
import { type FormType, NewMember, RegisteredMember } from '@wbssms/shared/membership';
import {
  fullName,
  NewPerson,
  type PersonProfile,
  RegisteredPerson,
  type Relative,
} from '@wbssms/shared/people';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ApiFailure, request } from '../../../api.ts';
import { useDates } from '../../../dates.ts';
import { useWrongFields } from '../../../form.ts';
import { Button } from '../../../ui/button.tsx';
import { BackLink } from '../../../ui/back-link.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Page } from '../../../ui/page.tsx';
import { DuplicateQuestion, OnlyOwnSections } from '../../duplicates/duplicate-question.tsx';
import {
  isOnlyRelative,
  newcomerOf,
  newcomerOfRelative,
  undecidedIn,
} from '../../duplicates/duplicates.ts';
import { FormChoice, FormFields, readFormFields } from '../../membership/form-fields.tsx';
import { peopleKey, personQuery } from '../people.ts';
import { justRegistered } from '../profile/profile-page.tsx';
import { ContactFields } from './contact-fields.tsx';
import { readForm } from './draft.ts';
import { FamilyFields } from './family-fields.tsx';
import { OriginFields } from './origin-fields.tsx';
import { PersonFields } from './person-fields.tsx';
import styles from './register.module.css';
import { WorkFields } from './work-fields.tsx';

/** Someone new, with a Form if they file one at once. */
type Newcomer = NewPerson | NewMember;

/** Registers someone new, or someone on record for another person, whose id is in the address. */
export function RegisterPage() {
  const { t } = useTranslation();
  const [parameters] = useSearchParams();
  const id = parameters.get('as');
  const { data: onRecord, error, refetch } = useQuery({ ...personQuery(id ?? ''), enabled: !!id });

  if (!id) return <Register key="new" />;
  if (onRecord && isOnlyRelative(onRecord)) return <Register key={id} onRecord={onRecord} />;
  return (
    <Page title={t('people:register.title')}>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!error && <p>{t(onRecord ? 'people:errors.already_registered' : 'app:loading')}</p>}
      {onRecord && <Link to={`/members/${id}`}>{fullName(onRecord)}</Link>}
    </Page>
  );
}

/** Registers a Learner, or a Member with their Form. The essential details come first. */
function Register({ onRecord }: { onRecord?: PersonProfile }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [birthDate, setBirthDate] = useState<RecordedDate | null>(
    onRecord?.personal?.birthDate ?? null,
  );
  const [formType, setFormType] = useState<FormType>();
  const { today } = useDates();
  const { isWrong, check, setWrong } = useWrongFields(form);
  /** What was sent, while the officer decides whom the person or the guardian may be. */
  const [undecided, setUndecided] = useState<{ person: Newcomer; paths: string[] }>();
  const [asked, setAsked] = useState(0);
  const register = useMutation({
    mutationFn: (person: Newcomer) =>
      'form' in person
        ? request(RegisteredMember, 'POST', '/members', person)
        : request(RegisteredPerson, 'POST', '/people', person),
    onSuccess: (registered: RegisteredPerson | RegisteredMember) => {
      void queryClient.invalidateQueries({ queryKey: peopleKey });
      const memberNumber = 'memberNumber' in registered ? registered.memberNumber : undefined;
      return navigate(`/members/${registered.id}`, { state: justRegistered(memberNumber) });
    },
    onError: (error, person) => {
      const paths = undecidedIn(error);
      setUndecided(paths && { person, paths });
      if (paths) return setAsked((before) => before + 1);
      if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (register.isPending) return;
    const draft = {
      ...readForm(event.currentTarget, !!onRecord?.contact?.phones.length),
      ...(onRecord && { onRecordAs: onRecord.id }),
    };
    const person = formType
      ? check(NewMember, { ...draft, form: readFormFields(draft.form) })
      : check(NewPerson, draft);
    if (person) register.mutate(person);
  };
  /** Goes on with the next question, or saves. */
  const decided = (person: Newcomer) => {
    const paths = undecided!.paths.slice(1);
    setUndecided({ person, paths: paths.length > 0 ? paths : undecided!.paths });
    if (paths.length === 0) register.mutate(person);
  };
  const back = () => {
    setUndecided(undefined);
    register.reset();
    requestAnimationFrame(() => form.current?.querySelector('input')?.focus());
  };

  return (
    <Page
      title={t('people:register.title')}
      actions={<BackLink to="/members">{t('people:list.all')}</BackLink>}
    >
      {undecided && (
        <Question
          key={`${asked} ${undecided.paths[0]}`}
          asked={asked}
          path={undecided.paths[0]!}
          person={undecided.person}
          busy={register.isPending || register.isSuccess}
          onDecided={decided}
          onBack={back}
        />
      )}
      {/* It keeps what was typed while a question takes its place. */}
      <div hidden={!!undecided}>
        <p>{t(onRecord ? 'people:register.onRecord' : 'people:register.explanation')}</p>
        <OnlyOwnSections />
        <form ref={form} className={styles.form} noValidate onSubmit={submit}>
          <FormChoice value={formType} onChange={setFormType} />
          <PersonFields onRecord={onRecord} isWrong={isWrong} onBirthDate={setBirthDate} />
          {isMinor(birthDate, today) && <FamilyFields isWrong={isWrong} />}
          <ContactFields isWrong={isWrong} />
          {formType && (
            <section className={styles.part} aria-labelledby="form">
              <h2 id="form">{t(`membership:forms.${formType}`)}</h2>
              <FormFields key={formType} type={formType} prefix="form." isWrong={isWrong} />
            </section>
          )}
          <OriginFields isWrong={isWrong} />
          <WorkFields isWrong={isWrong} />
          {register.error && <Failure error={register.error} />}
          <Button type="submit" look="main" busy={register.isPending}>
            {t('people:register.submit')}
          </Button>
        </form>
      </div>
    </Page>
  );
}

interface QuestionProps {
  /** Where in the request the undecided one is: the guardian, or the person. */
  path: string;
  person: Newcomer;
  asked: number;
  busy: boolean;
  onDecided: (person: Newcomer) => void;
  onBack: () => void;
}

/** Asks whether the person, or their new guardian, is on record already. */
function Question({ path, person, asked, busy, onDecided, onBack }: QuestionProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { guardian } = person.family;
  if (path === 'family.guardian.isSomeoneElse' && guardian) {
    return (
      <DuplicateQuestion
        title={t('duplicates:titleOwnGuardian')}
        newcomer={{ ...newcomerOf(person), notDuplicateOf: [] }}
        asked={asked}
        aboutGuardian
        busy={busy}
        onNotDuplicate={() =>
          onDecided({
            ...person,
            family: { ...person.family, guardian: { ...guardian, isSomeoneElse: true } },
          })
        }
        // Nobody is their own guardian, so there is something to correct.
        onSamePerson={onBack}
        onBack={onBack}
      />
    );
  }
  if (path.startsWith('family.') && guardian?.relative.kind === 'new') {
    const { relative } = guardian;
    const withRelative = (changed: Relative) =>
      onDecided({
        ...person,
        family: { ...person.family, guardian: { ...guardian, relative: changed } },
      });
    return (
      <DuplicateQuestion
        title={t('duplicates:titleGuardian')}
        newcomer={newcomerOfRelative(relative)}
        asked={asked}
        busy={busy}
        onNotDuplicate={(notDuplicateOf) => withRelative({ ...relative, notDuplicateOf })}
        onSamePerson={({ id }) => withRelative({ kind: 'existing', id })}
        onBack={onBack}
      />
    );
  }
  return (
    <DuplicateQuestion
      title={t('duplicates:title')}
      newcomer={newcomerOf(person)}
      asked={asked}
      busy={busy}
      onNotDuplicate={(notDuplicateOf) => onDecided({ ...person, notDuplicateOf })}
      onSamePerson={(same, notDuplicateOf) => {
        // Whoever is on record only for another person is registered now, on that record.
        if (isOnlyRelative(same)) onDecided({ ...person, onRecordAs: same.id, notDuplicateOf });
        else void navigate(`/members/${same.id}`);
      }}
      onBack={onBack}
    />
  );
}
