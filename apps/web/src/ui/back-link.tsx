import type { ReactNode } from 'react';
import { ButtonLink } from './button.tsx';
import { Icon } from './icon.tsx';

/** Leads from a page to the list that it belongs to. */
export const BackLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <ButtonLink to={to}>
    <Icon name="back" />
    {children}
  </ButtonLink>
);
