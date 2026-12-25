import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NewProgram, Program } from '@wbssms/shared/attendance';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { sectionsQuery, useSettingNames } from '../../school.ts';
import { Choices } from '../../ui/choices.tsx';
import { Button } from '../../ui/button.tsx';
import { Choice } from '../../ui/choice.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useAccess } from '../identity/session.ts';
import { programsKey, programsQuery, useAudience } from './attendance.ts';
import styles from './attendance.module.css';

export function ProgramsPage() {
  const { t } = useTranslation();
  const audienceOf = useAudience();
  const { data, error, refetch } = useQuery(programsQuery);
  const [added, setAdded] = useState<Program>();

  return (
    <Page title={t('attendance:programs.title')}>
      <p>{t('attendance:programs.explanation')}</p>
      <Notice>{added && t('attendance:programs.added', { name: added.name })}</Notice>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data?.items.length === 0 && <p>{t('attendance:programs.empty')}</p>}
      {data && data.items.length > 0 && (
        <Table
          name={t('attendance:programs.title')}
          stacked
          rows={data.items}
          rowKey={({ id }) => id}
          columns={[
            { label: t('attendance:fields.name'), cell: ({ name }) => name },
            { label: t('attendance:programs.audience'), cell: audienceOf },
          ]}
        />
      )}
      <section className={styles.part}>
        <h2>{t('attendance:programs.add')}</h2>
        {/* Empty again after each Program. */}
        <ProgramForm key={added?.id} onBegin={() => setAdded(undefined)} onAdded={setAdded} />
      </section>
    </Page>
  );
}

interface FormProps {
  onBegin: () => void;
  onAdded: (program: Program) => void;
}

function ProgramForm({ onBegin, onAdded }: FormProps) {
  const { t } = useTranslation();
  const access = useAccess();
  const nameOf = useSettingNames();
  const queryClient = useQueryClient();
  const sections = useQuery(sectionsQuery);
  const mayOpen = access.may('programs.manage');
  const [isOpen, setIsOpen] = useState(mayOpen);
  const [wrong, setWrong] = useState({ name: false, sections: false });
  const form = useRef<HTMLFormElement>(null);
  const add = useMutation({
    mutationFn: (program: NewProgram) => request(Program, 'POST', '/attendance/programs', program),
    onSuccess: (program) => {
      void queryClient.invalidateQueries({ queryKey: programsKey });
      onAdded(program);
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (add.isPending) return;
    onBegin();
    const typed = new FormData(event.currentTarget);
    const { data, error } = NewProgram.safeParse({
      name: typed.get('name'),
      sectionIds: isOpen ? null : typed.getAll('sectionIds'),
    });
    const isWrong = (field: string) => error?.issues.some(({ path }) => path[0] === field) ?? false;
    const problems = { name: isWrong('name'), sections: isWrong('sectionIds') };
    setWrong(problems);
    if (data) return add.mutate(data);
    const first = problems.name ? 'name' : 'sectionIds';
    form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  return (
    <form ref={form} className={styles.form} noValidate onSubmit={submit}>
      <TextField
        label={t('attendance:fields.name')}
        name="name"
        autoComplete="off"
        hint={t('attendance:programs.nameHint')}
        error={wrong.name ? t('settings:names.wrong') : undefined}
      />
      {mayOpen && (
        <Choice
          label={t('attendance:programs.audience')}
          options={[
            { value: 'open', label: t('attendance:programs.open') },
            { value: 'sections', label: t('attendance:programs.chosen') },
          ]}
          value={isOpen ? 'open' : 'sections'}
          onChange={(value) => setIsOpen(value === 'open')}
        />
      )}
      {isOpen ? (
        <p className={styles.soft}>{t('attendance:programs.openHint')}</p>
      ) : (
        <Choices
          legend={t('attendance:fields.sectionIds')}
          aria-describedby={wrong.sections ? 'sections-error' : undefined}
        >
          <p className={styles.soft}>{t('attendance:programs.chosenHint')}</p>
          {sections.error && (
            <Failure error={sections.error} onRetry={() => void sections.refetch()} />
          )}
          <div>
            {sections.data?.items
              .filter(({ id }) => access.may('programs.manage', { sectionId: id }))
              .map((section) => (
                <label key={section.id}>
                  <input type="checkbox" name="sectionIds" value={section.id} />
                  {nameOf('sections', section)}
                </label>
              ))}
          </div>
          <p id="sections-error" className={styles.error} aria-live="polite">
            {wrong.sections && t('attendance:programs.sectionsMissing')}
          </p>
        </Choices>
      )}
      {add.error && <Failure error={add.error} />}
      <Button type="submit" look="main" busy={add.isPending}>
        {t('attendance:programs.submit')}
      </Button>
    </form>
  );
}
