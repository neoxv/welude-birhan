import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ZodType } from 'zod';
import { command, request } from '../../api.ts';
import type { IsWrong } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { peopleKey } from '../people/people.ts';
import { EditForm } from './edit-form.tsx';
import type { Details, Field } from './shown-details.ts';

/** Details as they were when the form was opened. The API refuses a save from an older version. */
export interface Opened {
  version: number;
  details: Partial<Details>;
}

export interface InputsProps {
  /** What the inputs hold at first. They are named after the details, such as `emergencyContact.name`. */
  start: Partial<Details>;
  isWrong: IsWrong;
}

/** Some details that are read and changed together. */
export interface Part {
  /** A translation key that says what is edited. */
  title: string;
  fields: readonly Field[];
  inputs: ComponentType<InputsProps>;
}

interface Props {
  part: Part;
  /** Where the details are read and changed. */
  path: string;
  schema: ZodType<Opened>;
  mayEdit: boolean;
  /** The details for reading, whose place the form takes while they are edited. */
  children: ReactNode;
}

/** Shows some details of a person and, to whoever may, a button to change them in place. */
export function EditablePart({ part, path, schema, mayEdit, children }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const button = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<Opened>();
  const [isSaved, setIsSaved] = useState<boolean>();
  // Read anew each time, so that a form never starts from something that was read long ago.
  const read = () => request(schema, 'GET', path);
  const open = useMutation({ mutationFn: read, onSuccess: setOpened });

  const close = (saved: boolean) => {
    setOpened(undefined);
    setIsSaved(saved);
  };
  // When the form goes, the keyboard focus would go with it.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !opened) button.current?.querySelector('button')?.focus();
    wasOpen.current = opened !== undefined;
  }, [opened]);

  return (
    <>
      {/* There from when the form opens, so that screen readers know it before it says something. */}
      {isSaved !== undefined && <Notice>{isSaved ? t('editing:saved') : undefined}</Notice>}
      {opened ? (
        <EditForm
          part={part}
          opened={opened}
          reopen={read}
          save={(change) => command('PATCH', path, change)}
          onSaved={() => {
            void queryClient.invalidateQueries({ queryKey: peopleKey });
            close(true);
          }}
          onCancel={() => close(false)}
        />
      ) : (
        <>
          {children}
          {open.error && <Failure error={open.error} />}
          {mayEdit && (
            <div ref={button}>
              <Button
                aria-label={t(part.title)}
                busy={open.isPending}
                onClick={() => {
                  setIsSaved(false);
                  open.mutate();
                }}
              >
                {t('editing:edit')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
