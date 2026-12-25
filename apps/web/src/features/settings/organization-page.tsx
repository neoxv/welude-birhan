import { useQuery } from '@tanstack/react-query';
import { type NewUnit, SettingName, Unit, UnitType } from '@wbssms/shared/settings';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { unitsQuery, useSettingsChange } from './settings.ts';
import styles from './settings.module.css';

/** What the form is about: a unit that exists, or a new one below another. */
type Chosen = { id: string } | { below: string | null };

export function OrganizationPage() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(unitsQuery);
  const [chosen, setChosen] = useState<Chosen>();
  const [done, setDone] = useState<string>();
  const units = data?.items ?? [];
  const unit = chosen && 'id' in chosen ? units.find(({ id }) => id === chosen.id) : undefined;

  const choose = (next: Chosen) => {
    setDone(undefined);
    setChosen(next);
  };

  return (
    <Page
      title={t('settings:organization.title')}
      actions={
        <Button onClick={() => choose({ below: null })}>{t('settings:organization.add')}</Button>
      }
    >
      <p>{t('settings:organization.explanation')}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && (
        <div className={styles.beside}>
          <nav className={styles.tree} aria-label={t('settings:organization.tree')}>
            <Branch
              units={units}
              parentId={null}
              chosenId={unit?.id}
              onChoose={(id) => choose({ id })}
            />
          </nav>
          <section className={styles.section}>
            <Notice>{done}</Notice>
            {!chosen && <p>{t('settings:organization.choose')}</p>}
            {chosen && (unit || 'below' in chosen) && (
              <UnitForm
                key={JSON.stringify(chosen)}
                unit={unit}
                below={'below' in chosen ? chosen.below : null}
                units={units}
                onBegin={() => setDone(undefined)}
                onSaved={({ id }) => {
                  setDone(unit ? t('settings:form.saved') : t('settings:organization.added'));
                  setChosen({ id });
                }}
                onAddBelow={(below) => choose({ below })}
              />
            )}
          </section>
        </div>
      )}
    </Page>
  );
}

interface BranchProps {
  units: Unit[];
  parentId: string | null;
  chosenId: string | undefined;
  onChoose: (id: string) => void;
}

function Branch({ units, parentId, chosenId, onChoose }: BranchProps) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const children = units.filter((unit) => unit.parentId === parentId);
  if (children.length === 0) return null;
  return (
    <ul className={parentId === null ? styles.choices : undefined}>
      {children.map((unit) => {
        const name = nameOf('units', unit);
        return (
          <li key={unit.id}>
            <button
              type="button"
              className={styles.choice}
              aria-current={unit.id === chosenId || undefined}
              onClick={() => onChoose(unit.id)}
            >
              {unit.active ? name : t('settings:organization.notActive', { name })}
            </button>
            <Branch units={units} parentId={unit.id} chosenId={chosenId} onChoose={onChoose} />
          </li>
        );
      })}
    </ul>
  );
}

interface UnitFormProps {
  unit: Unit | undefined;
  /** Where a new unit begins. */
  below: string | null;
  units: Unit[];
  onBegin: () => void;
  onSaved: (unit: Unit) => void;
  onAddBelow: (parentId: string) => void;
}

function UnitForm({ unit, below, units, onBegin, onSaved, onAddBelow }: UnitFormProps) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const heading = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const typeField = useRef<HTMLSelectElement>(null);
  const parentField = useRef<HTMLSelectElement>(null);
  const startField = useRef<DateFieldHandle>(null);
  const endField = useRef<DateFieldHandle>(null);
  const [startsOn, setStartsOn] = useState(() => fullDate(unit?.startsOn));
  const [endsOn, setEndsOn] = useState(() => fullDate(unit?.endsOn));
  const [wrong, setWrong] = useState({ name: false, type: false });
  const save = useSettingsChange((values: NewUnit) =>
    unit
      ? request(Unit, 'PATCH', `/organization/units/${unit.id}`, values)
      : request(Unit, 'POST', '/organization/units', values),
  );
  // On a phone the form is far below the tree, so choosing a unit has to lead there.
  useEffect(() => heading.current?.focus(), []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    onBegin();
    const name = SettingName.safeParse(nameField.current?.value);
    const type = UnitType.safeParse(typeField.current?.value);
    setWrong({ name: !name.success, type: !type.success });
    if (!name.success) return nameField.current?.focus();
    if (!type.success) return typeField.current?.focus();
    if (startsOn === 'invalid') return startField.current?.focus();
    if (endsOn === 'invalid') return endField.current?.focus();
    save.mutate(
      {
        name: name.data,
        type: type.data,
        parentId: parentField.current?.value || null,
        startsOn: startsOn?.date ?? null,
        endsOn: endsOn?.date ?? null,
      },
      { onSuccess: onSaved },
    );
  };

  /** Different units may have the same name, so each is offered with the one it belongs to. */
  const placeOf = (candidate: Unit) => {
    const parent = units.find(({ id }) => id === candidate.parentId);
    const name = nameOf('units', candidate);
    return parent
      ? t('settings:organization.nameIn', { name, parent: nameOf('units', parent) })
      : name;
  };
  const possibleParents = units.filter((candidate) => !unit || !isWithin(candidate, unit, units));

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <h2 ref={heading} tabIndex={-1}>
        {unit ? nameOf('units', unit) : t('settings:organization.add')}
      </h2>
      {save.error && <Failure error={save.error} />}
      <TextField
        ref={nameField}
        label={t('settings:organization.name')}
        name="name"
        defaultValue={unit?.name}
        autoComplete="off"
        hint={t('settings:names.english')}
        error={wrong.name ? t('settings:names.wrong') : undefined}
      />
      <SelectField
        ref={typeField}
        label={t('settings:organization.type')}
        name="type"
        defaultValue={unit?.type ?? ''}
        emptyOption={t('settings:organization.chooseType')}
        options={UnitType.options.map((value) => ({
          value,
          label: t(`settings:unitTypes.${value}`),
        }))}
        error={wrong.type ? t('settings:organization.chooseType') : undefined}
      />
      <SelectField
        ref={parentField}
        label={t('settings:organization.parent')}
        name="parentId"
        defaultValue={(unit ? unit.parentId : below) ?? ''}
        emptyOption={t('settings:organization.top')}
        options={possibleParents.map((candidate) => ({
          value: candidate.id,
          label: placeOf(candidate),
        }))}
      />
      <DateField
        ref={startField}
        label={t('settings:organization.startsOn')}
        defaultValue={startsOn === 'invalid' ? undefined : startsOn}
        onChange={setStartsOn}
        hint={t('settings:organization.startsOnHint')}
      />
      <DateField
        ref={endField}
        label={t('settings:organization.endsOn')}
        defaultValue={endsOn === 'invalid' ? undefined : endsOn}
        onChange={setEndsOn}
        hint={t('settings:organization.endsOnHint')}
      />
      <div className={styles.actions}>
        <Button type="submit" look="main" busy={save.isPending}>
          {unit ? t('settings:form.save') : t('settings:organization.submitNew')}
        </Button>
        {unit && (
          <Button onClick={() => onAddBelow(unit.id)}>{t('settings:organization.addBelow')}</Button>
        )}
      </div>
    </form>
  );
}

const fullDate = (date: string | null | undefined): DateFieldValue =>
  date ? { date, precision: 'day' } : undefined;

/** Whether a unit is this one or below it, and so cannot be what it belongs to. */
function isWithin(unit: Unit, top: Unit, units: Unit[]): boolean {
  if (unit.id === top.id) return true;
  const parent = units.find(({ id }) => id === unit.parentId);
  return parent !== undefined && isWithin(parent, top, units);
}
