import {
  type Calendar,
  daysInMonth,
  type EnteredDate,
  enteredAs,
  type IsoDate,
  monthsIn,
  Precision,
  problemWith,
  type RecordedDate,
  recordDate,
  yearRange,
} from '@wbssms/shared/calendar';
import {
  type FocusEvent,
  type ReactNode,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../dates.ts';
import styles from './date-field.module.css';

/** `undefined` while the field is empty, and `'invalid'` while it holds no date that can be sent. */
export type DateFieldValue = RecordedDate | 'invalid' | undefined;

export interface DateFieldHandle {
  /** Goes to the field and shows what is wrong with it: for a form that cannot be sent yet. */
  focus: () => void;
}

/** Milliseconds from pressing a button to letting it go, for nearly everyone. */
const PRESS_TAKES = 300;

interface Props {
  label: string;
  /** The stored date. To put in another one later, give the field a new `key`. */
  defaultValue?: RecordedDate | undefined;
  onChange: (value: DateFieldValue) => void;
  /** Also accepts a month, a year or an estimated age. Without it only a full date will do. */
  approximate?: boolean;
  /** Help beside the field's own, such as what leaving it empty means. */
  hint?: string | undefined;
  /** What the page has against the value. The field itself explains a date that cannot exist. */
  error?: string | undefined;
  ref?: React.Ref<DateFieldHandle>;
}

/** A date, typed in the calendar the user has chosen. Works on every page inside the shell. */
export function DateField({
  label,
  defaultValue,
  onChange,
  approximate = false,
  hint,
  error,
  ref,
}: Props) {
  const { t } = useTranslation();
  const { calendar, today } = useDates();
  const id = useId();
  const parts = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(() => typedFrom(defaultValue, calendar, today));
  const [value, setValue] = useState<DateFieldValue>(defaultValue);
  const [isInside, setIsInside] = useState(false);
  const [explains, setExplains] = useState(false);

  // Follows the user's calendar, but never turns half a date, or one being typed, into another.
  if (typed.calendar !== calendar && value !== 'invalid' && !isInside) {
    setTyped(value ? typedFrom(value, calendar, today) : { ...typed, calendar });
  }

  useImperativeHandle(ref, () => ({
    focus: () => {
      setExplains(true);
      parts.current?.querySelector<HTMLElement>('input, select')?.focus();
    },
  }));

  const change = (changes: Partial<Typed>) => {
    const next = { ...typed, ...changes };
    const entered = read(next);
    const nextValue =
      typeof entered === 'object'
        ? problemWith(entered)
          ? 'invalid'
          : recordDate(entered, today)
        : entered;
    setTyped(next);
    setValue(nextValue);
    onChange(nextValue);
  };

  const leave = (event: FocusEvent) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setIsInside(false);
    // Pressing a button below leaves the field first. An explanation that appeared at once would
    // move the button away before the press is complete, and nothing would happen.
    setTimeout(() => setExplains(true), PRESS_TAKES);
  };

  const explain = (): string | undefined => {
    if (value !== 'invalid') return error;
    if (!explains) return undefined;
    const entered = read(typed);
    const problem = typeof entered === 'object' ? problemWith(entered) : undefined;
    if (!problem) {
      return typed.precision === 'age'
        ? t('calendar:errors.age_incomplete')
        : t('calendar:errors.incomplete');
    }
    const [year, month] = [Number(typed.year), Number(typed.month)];
    return t(`calendar:errors.${problem}`, {
      ...yearRange,
      year,
      month: typed.month && t(`calendar:${typed.calendar}.months.${month}`),
      count: daysInMonth(typed.calendar, year, month),
    });
  };
  const explanation = explain();
  const months = Array.from({ length: monthsIn(typed.calendar) }, (_, index) => index + 1);

  const shared = {
    'aria-invalid': explanation ? true : undefined,
    'aria-describedby': explanation && `${id}-error`,
  };
  /** The labels stand beside their inputs: around a list, one would be read with every option. */
  const part = (name: 'precision' | 'day' | 'month' | 'year' | 'age', input: ReactNode) => (
    <div className={styles.part}>
      <label htmlFor={`${id}-${name}`}>{t(`calendar:field.${name}`)}</label>
      {input}
    </div>
  );
  const number = (name: 'day' | 'year' | 'age') =>
    part(
      name,
      <input
        {...shared}
        id={`${id}-${name}`}
        className={`${styles.input} ${name === 'year' ? styles.long : styles.short}`}
        inputMode="numeric"
        autoComplete="off"
        value={typed[name]}
        onChange={(event) => change({ [name]: event.target.value })}
      />,
    );

  return (
    <fieldset
      className={styles.field}
      aria-describedby={`${id}-hint`}
      onFocus={() => setIsInside(true)}
      onBlur={leave}
    >
      <legend className={styles.legend}>{label}</legend>
      {approximate &&
        part(
          'precision',
          <select
            id={`${id}-precision`}
            className={styles.input}
            value={typed.precision}
            onChange={(event) => change({ precision: Precision.parse(event.target.value) })}
          >
            {Precision.options.map((precision) => (
              <option key={precision} value={precision}>
                {t(`calendar:field.precisions.${precision}`)}
              </option>
            ))}
          </select>,
        )}
      <div ref={parts} className={styles.parts}>
        {typed.precision === 'day' && number('day')}
        {(typed.precision === 'day' || typed.precision === 'month') &&
          part(
            'month',
            <select
              {...shared}
              id={`${id}-month`}
              className={styles.input}
              value={typed.month}
              onChange={(event) => change({ month: event.target.value })}
            >
              <option value="">{t('calendar:field.chooseMonth')}</option>
              {months.map((month) => (
                <option key={month} value={month}>
                  {t('calendar:field.monthOption', {
                    number: month,
                    name: t(`calendar:${typed.calendar}.months.${month}`),
                  })}
                </option>
              ))}
            </select>,
          )}
        {typed.precision === 'age' ? number('age') : number('year')}
      </div>
      <p id={`${id}-hint`} className={styles.hint}>
        {typed.precision !== 'age' && t(`calendar:field.typedIn.${typed.calendar}`)}
        {typed.precision !== 'day' && ` ${t('calendar:field.approximate')}`}
        {hint && ` ${hint}`}
      </p>
      {explanation && (
        <p id={`${id}-error`} className={styles.error}>
          {explanation}
        </p>
      )}
    </fieldset>
  );
}

/** The contents of the inputs, and the calendar they are meant in. */
interface Typed {
  calendar: Calendar;
  precision: Precision;
  day: string;
  month: string;
  year: string;
  age: string;
}

function typedFrom(value: RecordedDate | undefined, calendar: Calendar, today: IsoDate): Typed {
  const empty = { calendar, precision: 'day' as const, day: '', month: '', year: '', age: '' };
  if (!value) return empty;
  const numbers = Object.entries(enteredAs(value, calendar, today)).map(([part, content]) => [
    part,
    String(content),
  ]);
  return { ...empty, ...(Object.fromEntries(numbers) as Partial<Typed>) };
}

/** Leaves out what the chosen precision does not need. */
function read(typed: Typed): EnteredDate | 'invalid' | undefined {
  const { calendar, precision } = typed;
  const needed = {
    day: [typed.year, typed.month, typed.day],
    month: [typed.year, typed.month],
    year: [typed.year],
    age: [typed.age],
  }[precision].map((text) => text.trim());
  if (needed.every((text) => text === '')) return undefined;
  if (!needed.every((text) => /^\d+$/.test(text))) return 'invalid';
  const [first = 0, month = 0, day = 0] = needed.map(Number);
  switch (precision) {
    case 'day':
      return { calendar, precision, year: first, month, day };
    case 'month':
      return { calendar, precision, year: first, month };
    case 'year':
      return { calendar, precision, year: first };
    case 'age':
      return { calendar, precision, age: first };
  }
}
