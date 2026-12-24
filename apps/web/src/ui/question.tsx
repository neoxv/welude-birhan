import { type ReactNode, useEffect, useRef } from 'react';
import { Button } from './button.tsx';
import { Warning } from './warning.tsx';

interface Props {
  title: string;
  confirm: string;
  /** Another object each time that it is asked, even about the same, to lead people to it. */
  asked: object;
  busy: boolean;
  onConfirm: () => void;
  children: ReactNode;
}

/** Asks whether something unusual is meant so, before it is saved. */
export function Question({ title, confirm, asked, busy, onConfirm, children }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    // The focus brings only the heading into view, and not what there is to read and to press.
    heading.current?.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [asked]);
  return (
    <Warning>
      <h3 ref={heading} tabIndex={-1}>
        {title}
      </h3>
      <p>{children}</p>
      <div>
        <Button busy={busy} onClick={onConfirm}>
          {confirm}
        </Button>
      </div>
    </Warning>
  );
}
