import { useTranslation } from 'react-i18next';
import { useSectionNames } from './people.ts';

interface Props {
  /** Of `useAccess().sections(...)`. For the whole school nothing is shown. */
  sections: 'all' | readonly string[];
  /** The key of another text with `{{sections}}`. */
  text?: string;
}

/** Tells a user of some Sections that a page is only about the people of those. */
export function OnlySections({ sections, text = 'people:list.onlySections' }: Props) {
  const { t, i18n } = useTranslation();
  const sectionName = useSectionNames();
  if (sections === 'all') return null;
  return (
    <p>
      {t(text, { sections: new Intl.ListFormat(i18n.language).format(sections.map(sectionName)) })}
    </p>
  );
}
