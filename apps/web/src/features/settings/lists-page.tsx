import { useQuery } from '@tanstack/react-query';
import {
  ListItem,
  type ListItemChange,
  ListName,
  type Lists,
  SettingName,
} from '@wbssms/shared/settings';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { Badge } from '../../ui/badge.tsx';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useSettingsChange } from './settings.ts';
import styles from './settings.module.css';

export function ListsPage() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(listsQuery);
  const [list, setList] = useState<ListName>('occupations');

  return (
    <Page title={t('settings:listsPage.title')}>
      <p>{t('settings:listsPage.explanation')}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && (
        <div className={styles.beside}>
          <ul
            className={`${styles.choices} ${styles.tree}`}
            aria-label={t('settings:listsPage.title')}
          >
            {ListName.options.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className={styles.choice}
                  aria-current={name === list || undefined}
                  onClick={() => setList(name)}
                >
                  {t(`settings:lists.${name}`)}
                </button>
              </li>
            ))}
          </ul>
          <Items key={list} list={list} items={data.lists[list]} />
        </div>
      )}
    </Page>
  );
}

function Items({ list, items }: { list: ListName; items: Lists['lists'][ListName] }) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const [done, setDone] = useState<string>();
  const [renamed, setRenamed] = useState<ListItem>();
  const [formsSent, setFormsSent] = useState(0);
  const path = `/lists/${list}/items`;
  const retire = useSettingsChange(({ id, ...change }: ListItemChange & { id: string }) =>
    request(ListItem, 'PATCH', `${path}/${id}`, change),
  );
  const shown = (item: ListItem) => nameOf(`items.${list}`, item);
  const begin = () => {
    setDone(undefined);
    retire.reset();
  };
  const finish = (message: string) => {
    setDone(message);
    setRenamed(undefined);
    setFormsSent((count) => count + 1);
  };

  return (
    <section className={styles.section}>
      <h2>{t(`settings:lists.${list}`)}</h2>
      <Notice>{done}</Notice>
      {retire.error && <Failure error={retire.error} />}
      <Table
        name={t(`settings:lists.${list}`)}
        stacked
        rows={items}
        rowKey={({ id }) => id}
        columns={[
          { label: t('settings:listsPage.item'), cell: shown },
          {
            label: t('settings:listsPage.state'),
            cell: ({ retired }) =>
              retired ? (
                <Badge>{t('settings:listsPage.retired')}</Badge>
              ) : (
                <Badge tone="good">{t('settings:listsPage.offered')}</Badge>
              ),
          },
          {
            label: t('settings:listsPage.change'),
            cell: (item) => (
              <div className={styles.actions}>
                <Button
                  aria-label={t('settings:listsPage.renameItem', { name: shown(item) })}
                  onClick={() => {
                    begin();
                    setRenamed(item);
                  }}
                >
                  {t('settings:listsPage.rename')}
                </Button>
                {item.fixed ? (
                  <span className={styles.soft}>{t('settings:listsPage.fixed')}</span>
                ) : (
                  <Button
                    aria-label={t(
                      item.retired
                        ? 'settings:listsPage.restoreItem'
                        : 'settings:listsPage.retireItem',
                      { name: shown(item) },
                    )}
                    busy={retire.isPending}
                    onClick={() => {
                      begin();
                      retire.mutate(
                        { id: item.id, retired: !item.retired },
                        {
                          onSuccess: ({ retired }) =>
                            setDone(
                              t(
                                retired
                                  ? 'settings:listsPage.isRetired'
                                  : 'settings:listsPage.isRestored',
                              ),
                            ),
                        },
                      );
                    }}
                  >
                    {t(item.retired ? 'settings:listsPage.restore' : 'settings:listsPage.retire')}
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
      {renamed ? (
        <NameForm
          key={renamed.id}
          title={t('settings:listsPage.renameItem', { name: shown(renamed) })}
          name={renamed.name}
          submit={t('settings:form.save')}
          save={(name) => request(ListItem, 'PATCH', `${path}/${renamed.id}`, { name })}
          onBegin={begin}
          onSaved={() => finish(t('settings:form.saved'))}
          onCancel={() => setRenamed(undefined)}
        />
      ) : (
        <NameForm
          // A new form, and so an empty one, after each item.
          key={formsSent}
          title={t('settings:listsPage.add')}
          submit={t('settings:listsPage.submitNew')}
          save={(name) => request(ListItem, 'POST', path, { name })}
          onBegin={begin}
          onSaved={() => finish(t('settings:listsPage.added'))}
        />
      )}
    </section>
  );
}

interface NameFormProps {
  title: string;
  /** The present name, or none for a new item. */
  name?: string;
  submit: string;
  save: (name: string) => Promise<unknown>;
  onBegin: () => void;
  onSaved: () => void;
  onCancel?: () => void;
}

function NameForm({ title, name, submit, save, onBegin, onSaved, onCancel }: NameFormProps) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const [isWrong, setIsWrong] = useState(false);
  const change = useSettingsChange(save);
  const isRenaming = name !== undefined;
  useEffect(() => {
    if (isRenaming) field.current?.focus();
  }, [isRenaming]);

  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (change.isPending) return;
    onBegin();
    const typed = SettingName.safeParse(field.current?.value);
    setIsWrong(!typed.success);
    if (typed.success) change.mutate(typed.data, { onSuccess: onSaved });
    else field.current?.focus();
  };

  return (
    <form className={styles.form} noValidate onSubmit={send}>
      <h3>{title}</h3>
      {change.error && <Failure error={change.error} />}
      <TextField
        ref={field}
        label={t('settings:listsPage.name')}
        name="name"
        defaultValue={name}
        autoComplete="off"
        hint={t('settings:names.english')}
        error={isWrong ? t('settings:names.wrong') : undefined}
      />
      <div className={styles.actions}>
        <Button type="submit" look="main" busy={change.isPending}>
          {submit}
        </Button>
        {onCancel && <Button onClick={onCancel}>{t('settings:form.cancel')}</Button>}
      </div>
    </form>
  );
}
