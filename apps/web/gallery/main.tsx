/**
 * Shows components that have rules of their own on a page that is never shipped: `vite build` builds
 * only the application. See it at /gallery/ under `npm run dev`. The browser tests build it by itself.
 */
import '@fontsource-variable/noto-sans';
import '@fontsource-variable/noto-sans-ethiopic';
import '@fontsource-variable/noto-serif';
import '@fontsource-variable/noto-serif-ethiopic';
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import { Calendar } from '@wbssms/shared/calendar';
import type { Preferences } from '@wbssms/shared/preferences';
import { type FormEvent, StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useDates } from '../src/dates.ts';
import { LanguageChoice } from '../src/features/identity/language-choice.tsx';
import { SessionContext } from '../src/features/identity/session.ts';
import { i18next } from '../src/i18n.ts';
import { Button } from '../src/ui/button.tsx';
import { Choice } from '../src/ui/choice.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../src/ui/date-field.tsx';

function Gallery() {
  const [preferences, setPreferences] = useState<Preferences>({
    language: 'en',
    calendar: 'ethiopian',
  });
  const session = {
    user: { id: crypto.randomUUID(), username: 'gallery', roles: [], grants: [], preferences },
    signedInAt: '2026-12-20T09:00:00.000Z',
    idleMinutes: 30,
    mustSetUpTwoStep: false,
    today: '2026-12-20',
  };
  return (
    <SessionContext value={session}>
      <main style={{ display: 'grid', gap: '2rem', maxWidth: '40rem', padding: '1rem' }}>
        <h1>Gallery</h1>
        <LanguageChoice
          value={preferences.language}
          onChange={(language) => {
            setPreferences({ ...preferences, language });
            void i18next.changeLanguage(language);
          }}
        />
        <Choice
          label="Calendar"
          options={Calendar.options.map((calendar) => ({ value: calendar, label: calendar }))}
          value={preferences.calendar}
          onChange={(calendar) => setPreferences({ ...preferences, calendar })}
        />
        <BirthDateForm />
        <Example label="Start date" />
        <Example
          label="Stored birth date"
          approximate
          defaultValue={{ date: '2008-03-10', precision: 'year' }}
        />
      </main>
    </SessionContext>
  );
}

/** How a page uses the field in a form that needs the date. */
function BirthDateForm() {
  const field = useRef<DateFieldHandle>(null);
  const [birthDate, setBirthDate] = useState<DateFieldValue>();
  const [isMissing, setIsMissing] = useState(false);
  const [sent, setSent] = useState<string>();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setIsMissing(!birthDate);
    if (!birthDate || birthDate === 'invalid') field.current?.focus();
    else setSent(JSON.stringify(birthDate));
  };

  return (
    <form noValidate onSubmit={submit} style={{ display: 'grid', gap: '1rem' }}>
      <DateField
        ref={field}
        label="Birth date"
        approximate
        onChange={setBirthDate}
        error={isMissing && !birthDate ? 'Enter the birth date' : undefined}
      />
      <Button type="submit" look="main">
        Register
      </Button>
      <output aria-label="Sent">{sent}</output>
      <Shown label="Birth date" value={birthDate} />
    </form>
  );
}

function Example(props: Omit<Parameters<typeof DateField>[0], 'onChange'>) {
  const [value, setValue] = useState<DateFieldValue>(props.defaultValue);
  return (
    <div>
      <DateField {...props} onChange={setValue} />
      <Shown label={props.label} value={value} />
    </div>
  );
}

function Shown({ label, value }: { label: string; value: DateFieldValue }) {
  const { showDate } = useDates();
  const isDate = value && value !== 'invalid';
  return (
    <>
      <output aria-label={`${label}, value`}>{JSON.stringify(value)}</output>
      <br />
      <output aria-label={`${label}, shown`}>{isDate && showDate(value)}</output>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
