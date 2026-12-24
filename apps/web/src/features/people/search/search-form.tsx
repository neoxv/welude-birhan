import type { ListItem, Section } from '@wbssms/shared/settings';
import { Gender } from '@wbssms/shared/people';
import { PeopleSearch } from '@wbssms/shared/people-search';
import { Category, Status } from '@wbssms/shared/standing';
import { type FormEvent, type RefObject, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, type To, useNavigate } from 'react-router';
import { readInputs, useWrongFields } from '../../../form.ts';
import { useSettingNames } from '../../../school.ts';
import { Button } from '../../../ui/button.tsx';
import { SelectField } from '../../../ui/select-field.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { useAccess } from '../../identity/session.ts';
import { useSectionNames } from '../people.ts';
import { addressOf as addressInRegister } from './people-search.ts';
import styles from './search.module.css';

/** What the filters by Section and by list offer. */
export interface Choices {
  sections: Section[];
  lists: Record<'education_levels' | 'occupations' | 'employment', ListItem[]>;
}

type Filter = Exclude<keyof PeopleSearch, 'text'>;

/** Which list each of these filters takes its choices from. */
const listOf = {
  educationLevelId: 'education_levels',
  occupationId: 'occupations',
  employmentId: 'employment',
} as const;

/** What each filter is called, what it can be, and how a value of it is written. */
export function useFilters({ sections, lists }: Choices) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const options: Record<
    Exclude<Filter, 'minAge' | 'maxAge'>,
    { value: string; label: string }[]
  > = {
    sectionId: sections.map((section) => ({
      value: section.id,
      label: nameOf('sections', section),
    })),
    kind: [
      { value: 'learner', label: t('people:learner') },
      { value: 'member', label: t('people:search.member') },
      { value: 'former_learner', label: t('people:formerLearner') },
    ],
    category: Category.options.map((value) => ({
      value,
      label: t(`membership:categories.${value}`),
    })),
    status: Status.options.map((value) => ({ value, label: t(`membership:statuses.${value}`) })),
    gender: Gender.options.map((value) => ({ value, label: t(`people:genders.${value}`) })),
    ...mapValues(listOf, (list) =>
      lists[list].map((item) => ({ value: item.id, label: nameOf(`items.${list}`, item) })),
    ),
    profile: [{ value: 'incomplete', label: t('people:search.incomplete') }],
  };
  const label = (filter: Filter): string =>
    ({
      ...{ sectionId: t('people:fields.sectionId'), kind: t('people:search.kind') },
      ...{ category: t('membership:fields.category'), status: t('membership:fields.status') },
      ...{ gender: t('people:fields.gender'), profile: t('people:list.profile') },
      ...{ minAge: t('people:search.minAge'), maxAge: t('people:search.maxAge') },
      educationLevelId: t('people:fields.educationLevelId'),
      occupationId: t('people:fields.occupationId'),
      employmentId: t('people:fields.employmentId'),
    })[filter];
  const show = (filter: Filter, value: string): string =>
    (filter in options &&
      options[filter as keyof typeof options].find((option) => option.value === value)?.label) ||
    value;
  return { options, label, show };
}

interface Props {
  /** The search that is shown now. */
  search: PeopleSearch;
  choices: Choices;
  textField: RefObject<HTMLInputElement | null>;
  /** Where another search is shown. In the register, if left out. */
  addressOf?: (search: PeopleSearch) => To;
  /** How ages are counted, on a page that is not about today. */
  ageHint?: string;
  /** Whether former Learners can be among those found. Reports leave them out. */
  hasFormer?: boolean;
}

/** Searches by one text and by filters. It offers only the filters that the user may use. */
export function SearchForm({
  search,
  choices,
  textField,
  addressOf = addressInRegister,
  ageHint,
  hasFormer = true,
}: Props) {
  const { t, i18n } = useTranslation();
  const access = useAccess();
  const navigate = useNavigate();
  const sectionName = useSectionNames();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check, setWrong } = useWrongFields(form);
  const { options: all, label } = useFilters(choices);
  const options = hasFormer
    ? all
    : { ...all, kind: all.kind.filter(({ value }) => value !== 'former_learner') };
  const personal = access.sections('personal_details.view');
  const mayKnow = personal === 'all' || personal.length > 0;
  const isPartial = personal !== 'all' && access.sections('basic_details.view') === 'all';

  // Going back, removing a filter or following a link changes the search, and the form follows. It
  // is not made anew, so the keyboard focus stays where it is.
  const shown = JSON.stringify(search);
  useEffect(() => {
    const values = JSON.parse(shown) as Record<string, string | number | undefined>;
    for (const input of form.current!.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      'input, select',
    )) {
      input.value = String(values[input.name] ?? '');
    }
  }, [shown]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const wanted = check(PeopleSearch, readInputs(event.currentTarget, {}));
    if (!wanted) return;
    if ((wanted.minAge ?? 0) > (wanted.maxAge ?? Infinity)) return setWrong(['maxAge']);
    void navigate(addressOf(wanted));
  };

  const select = (filter: keyof typeof options) => (
    <SelectField
      key={filter}
      label={label(filter)}
      name={filter}
      emptyOption={t('people:search.any')}
      options={options[filter]}
    />
  );
  const age = (filter: 'minAge' | 'maxAge') => (
    <TextField
      label={label(filter)}
      name={filter}
      type="number"
      inputMode="numeric"
      min={0}
      max={120}
      error={isWrong(filter) ? t('people:search.ageWrong') : undefined}
    />
  );
  const active = Object.keys(search).filter((name) => name !== 'text').length;

  return (
    <form
      ref={form}
      className={styles.form}
      role="search"
      aria-label={t('people:search.title')}
      noValidate
      onSubmit={submit}
    >
      <div className={styles.text}>
        <TextField
          ref={textField}
          label={t('people:search.text')}
          name="text"
          type="search"
          autoComplete="off"
          maxLength={100}
          hint={t(mayKnow ? 'people:search.textHint' : 'people:search.textHintBasic')}
          error={isWrong('text') ? t('people:search.textWrong') : undefined}
        />
        <Button type="submit" look="main">
          {t('people:search.submit')}
        </Button>
      </div>
      <details className={styles.filters}>
        <summary>
          {active > 0
            ? t('people:search.filtersActive', { count: active })
            : t('people:search.filters')}
        </summary>
        <div className={styles.fields}>
          {options.sectionId.length > 1 && select('sectionId')}
          {select('kind')}
          {select('category')}
          {select('status')}
        </div>
        {mayKnow && (
          <fieldset className={styles.personal}>
            <legend>{t('people:search.personal')}</legend>
            {isPartial && (
              <p>
                {t('people:search.personalOnly', {
                  sections: new Intl.ListFormat(i18n.language).format(personal.map(sectionName)),
                })}
              </p>
            )}
            <div className={styles.fields}>
              {age('minAge')}
              {age('maxAge')}
              {select('gender')}
              {select('educationLevelId')}
              {select('occupationId')}
              {select('employmentId')}
              {select('profile')}
            </div>
            <p>{ageHint ?? t('people:search.ageHint')}</p>
          </fieldset>
        )}
        <Button type="submit">{t('people:search.apply')}</Button>
      </details>
    </form>
  );
}

/** The filters in use, each with a way to remove it. `onRemove` gives the focus another place. */
export function ActiveFilters({
  search,
  choices,
  onRemove,
  addressOf = addressInRegister,
}: Pick<Props, 'search' | 'choices' | 'addressOf'> & { onRemove: () => void }) {
  const { t } = useTranslation();
  const { label, show } = useFilters(choices);
  const { text, ...filters } = search;
  const active = Object.entries(filters) as [Filter, string | number][];
  if (active.length === 0 && !text) return null;
  return (
    <ul className={styles.active} aria-label={t('people:search.active')}>
      {active.map(([filter, value]) => {
        const name = t('people:search.filter', {
          name: label(filter),
          value: show(filter, String(value)),
        });
        return (
          <li key={filter}>
            <Link
              to={addressOf({ ...search, [filter]: undefined })}
              aria-label={t('people:search.remove', { filter: name })}
              onClick={onRemove}
            >
              {name} <span aria-hidden="true">×</span>
            </Link>
          </li>
        );
      })}
      <li>
        <Link to={addressOf({})} className={styles.clear} onClick={onRemove}>
          {t('people:search.clear')}
        </Link>
      </li>
    </ul>
  );
}

const mapValues = <K extends string, V, R>(record: Record<K, V>, change: (value: V) => R) =>
  Object.fromEntries(
    Object.entries<V>(record).map(([key, value]) => [key, change(value)]),
  ) as Record<K, R>;
