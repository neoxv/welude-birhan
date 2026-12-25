import { useQuery } from '@tanstack/react-query';
import {
  type AgeBand,
  AgeBandSet,
  type NewAgeBandSet,
  Section,
  SectionChange,
} from '@wbssms/shared/settings';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { command, request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { sectionsQuery, useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { ageBandSetsQuery, useSettingsChange } from './settings.ts';
import styles from './settings.module.css';

export function SectionsPage() {
  const { t } = useTranslation();
  const sections = useQuery(sectionsQuery);
  const sets = useQuery(ageBandSetsQuery);
  const error = sections.error ?? sets.error;
  const retry = () => void Promise.all([sections.refetch(), sets.refetch()]);

  return (
    <Page title={t('settings:sectionsPage.title')}>
      <p>{t('settings:sectionsPage.explanation')}</p>
      {error && <Failure error={error} onRetry={retry} />}
      {!error && !(sections.data && sets.data) && <p>{t('app:loading')}</p>}
      {sections.data && sets.data && (
        <Sections sections={sections.data.items} sets={sets.data.items} />
      )}
    </Page>
  );
}

function Sections({ sections, sets }: { sections: Section[]; sets: AgeBandSet[] }) {
  const { t } = useTranslation();
  const { showDate, today } = useDates();
  const nameOf = useSettingNames();
  const [done, setDone] = useState<string>();
  const [setsChanged, setSetsChanged] = useState(0);
  const [changedId, setChangedId] = useState<string>();
  const changed = sections.find(({ id }) => id === changedId);
  const withdraw = useSettingsChange((startsOn: string) =>
    command('DELETE', `/sections/age-bands/${startsOn}`),
  );
  const finish = (message: string) => {
    setDone(message);
    setSetsChanged((count) => count + 1);
  };
  const begin = () => {
    setDone(undefined);
    withdraw.reset();
  };

  const agesOf = ({ minAge, maxAge }: Pick<AgeBand, 'minAge' | 'maxAge'>) =>
    maxAge === null
      ? t('settings:ages.from', { from: minAge })
      : t('settings:ages.fromTo', { from: minAge, to: maxAge });
  const inForce = sets.findLast(({ startsOn }) => !startsOn || startsOn <= today);
  const firstDay = ({ startsOn }: AgeBandSet) =>
    startsOn ? showDate(startsOn) : t('settings:sectionsPage.always');

  return (
    <>
      <Notice>{done}</Notice>
      {withdraw.error && <Failure error={withdraw.error} />}
      <Table
        name={t('settings:sectionsPage.title')}
        stacked
        rows={sections}
        rowKey={({ id }) => id}
        columns={[
          {
            label: t('settings:sectionsPage.section'),
            cell: (section) => nameOf('sections', section),
          },
          { label: t('settings:sectionsPage.letter'), cell: ({ letter }) => letter },
          { label: t('settings:sectionsPage.ages'), cell: agesOf },
          {
            label: t('settings:sectionsPage.change'),
            cell: (section) => (
              <Button
                aria-label={t('settings:sectionsPage.changeSection', {
                  name: nameOf('sections', section),
                })}
                onClick={() => {
                  begin();
                  setChangedId(section.id);
                }}
              >
                {t('settings:sectionsPage.change')}
              </Button>
            ),
          },
        ]}
      />
      {changed && (
        <SectionForm
          key={changed.id}
          section={changed}
          onBegin={begin}
          onSaved={() => {
            setDone(t('settings:form.saved'));
            setChangedId(undefined);
          }}
          onCancel={() => setChangedId(undefined)}
        />
      )}

      <section className={styles.section}>
        <h2>{t('settings:sectionsPage.planned')}</h2>
        <Table
          name={t('settings:sectionsPage.planned')}
          stacked
          rows={sets}
          rowKey={({ startsOn }) => startsOn ?? ''}
          columns={[
            {
              label: t('settings:sectionsPage.firstDay'),
              cell: (set) =>
                set === inForce
                  ? t('settings:sectionsPage.since', { date: firstDay(set) })
                  : firstDay(set),
            },
            ...sections.map((section) => ({
              label: nameOf('sections', section),
              cell: ({ bands }: AgeBandSet) =>
                agesOf(bands.find(({ sectionId }) => sectionId === section.id)!),
            })),
            {
              label: t('settings:sectionsPage.change'),
              cell: (set) =>
                set.startsOn &&
                set.startsOn >= today && (
                  <Button
                    aria-label={t('settings:sectionsPage.withdrawFrom', { date: firstDay(set) })}
                    busy={withdraw.isPending}
                    onClick={() => {
                      begin();
                      withdraw.mutate(set.startsOn!, {
                        onSuccess: () => finish(t('settings:sectionsPage.withdrawn')),
                      });
                    }}
                  >
                    {t('settings:sectionsPage.withdraw')}
                  </Button>
                ),
            },
          ]}
        />
      </section>

      <section className={styles.section}>
        <h2>{t('settings:sectionsPage.newAges')}</h2>
        <AgesForm
          // A new form after each change, which begins with the latest ages.
          key={setsChanged}
          sections={sections}
          latest={sets.at(-1)!}
          onBegin={begin}
          onSaved={() => finish(t('settings:sectionsPage.agesSaved'))}
        />
      </section>
    </>
  );
}

interface SectionFormProps {
  section: Section;
  onBegin: () => void;
  onSaved: () => void;
  onCancel: () => void;
}

function SectionForm({ section, onBegin, onSaved, onCancel }: SectionFormProps) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const name = useRef<HTMLInputElement>(null);
  const letter = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState({ name: false, letter: false });
  const save = useSettingsChange((change: SectionChange) =>
    request(Section, 'PATCH', `/sections/${section.id}`, change),
  );
  useEffect(() => name.current?.focus(), []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    onBegin();
    const typed = { name: name.current?.value, letter: letter.current?.value };
    const problems = {
      name: !SectionChange.shape.name.safeParse(typed.name).success,
      letter: !SectionChange.shape.letter.safeParse(typed.letter).success,
    };
    setWrong(problems);
    if (problems.name) name.current?.focus();
    else if (problems.letter) letter.current?.focus();
    else save.mutate(SectionChange.parse(typed), { onSuccess: onSaved });
  };

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <h2>{t('settings:sectionsPage.changeSection', { name: nameOf('sections', section) })}</h2>
      {save.error && <Failure error={save.error} />}
      <TextField
        ref={name}
        label={t('settings:sectionsPage.name')}
        name="name"
        defaultValue={section.name}
        autoComplete="off"
        hint={t('settings:names.english')}
        error={wrong.name ? t('settings:names.wrong') : undefined}
      />
      <TextField
        ref={letter}
        label={t('settings:sectionsPage.letter')}
        name="letter"
        defaultValue={section.letter}
        autoComplete="off"
        autoCapitalize="characters"
        hint={t('settings:sectionsPage.letterHint')}
        error={wrong.letter ? t('settings:sectionsPage.letterWrong') : undefined}
      />
      <div className={styles.actions}>
        <Button type="submit" look="main" busy={save.isPending}>
          {t('settings:form.save')}
        </Button>
        <Button onClick={onCancel}>{t('settings:form.cancel')}</Button>
      </div>
    </form>
  );
}

interface AgesFormProps {
  sections: Section[];
  latest: AgeBandSet;
  onBegin: () => void;
  onSaved: () => void;
}

function AgesForm({ sections, latest, onBegin, onSaved }: AgesFormProps) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const dayField = useRef<DateFieldHandle>(null);
  const [startsOn, setStartsOn] = useState<DateFieldValue>();
  const [dayMissing, setDayMissing] = useState(false);
  const [wrong, setWrong] = useState<string>();
  const save = useSettingsChange((set: NewAgeBandSet) =>
    request(AgeBandSet, 'POST', '/sections/age-bands', set),
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    onBegin();
    setWrong(undefined);
    setDayMissing(!startsOn);
    if (!startsOn || startsOn === 'invalid') return dayField.current?.focus();

    const form = event.currentTarget;
    const typed = new FormData(form);
    const bands: AgeBand[] = [];
    for (const { sectionId } of latest.bands) {
      const [minAge, maxAge] = [`${sectionId}-min`, `${sectionId}-max`].map((name) =>
        readAge(String(typed.get(name))),
      );
      const problem = typeof minAge !== 'number' ? 'min' : maxAge === undefined ? 'max' : undefined;
      if (problem) {
        const name = `${sectionId}-${problem}`;
        setWrong(name);
        return form.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
      }
      bands.push({ sectionId, minAge: minAge as number, maxAge: maxAge as number | null });
    }
    save.mutate({ startsOn: startsOn.date, bands }, { onSuccess: onSaved });
  };

  const ageField = (label: string, name: string, age: number | null) => (
    <TextField
      label={label}
      name={name}
      inputMode="numeric"
      autoComplete="off"
      defaultValue={age ?? ''}
      error={wrong === name ? t('settings:sectionsPage.ageWrong') : undefined}
    />
  );

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <p>{t('settings:sectionsPage.newAgesHint')}</p>
      <DateField
        ref={dayField}
        label={t('settings:sectionsPage.firstDay')}
        onChange={(value) => {
          setStartsOn(value);
          setDayMissing(false);
        }}
        error={dayMissing ? t('settings:sectionsPage.dayMissing') : undefined}
      />
      {latest.bands.map(({ sectionId, minAge, maxAge }) => (
        <fieldset key={sectionId} className={styles.ages}>
          <legend>
            {nameOf(
              'sections',
              sections.find(({ id }) => id === sectionId)!,
            )}
          </legend>
          {ageField(t('settings:sectionsPage.minAge'), `${sectionId}-min`, minAge)}
          {ageField(t('settings:sectionsPage.maxAge'), `${sectionId}-max`, maxAge)}
        </fieldset>
      ))}
      <p className={styles.soft}>{t('settings:sectionsPage.noLimit')}</p>
      {save.error && <Failure error={save.error} />}
      <Button type="submit" look="main" busy={save.isPending}>
        {t('settings:sectionsPage.submitAges')}
      </Button>
    </form>
  );
}

/** Null for an empty field, and undefined for something that is not an age. */
function readAge(typed: string): number | null | undefined {
  if (typed.trim() === '') return null;
  const age = /^\d{1,3}$/.test(typed.trim()) ? Number(typed) : undefined;
  return age !== undefined && age <= 120 ? age : undefined;
}
