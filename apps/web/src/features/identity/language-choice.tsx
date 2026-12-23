import { Language } from '@wbssms/shared/preferences';
import { useTranslation } from 'react-i18next';
import { Choice } from '../../ui/choice.tsx';

interface Props {
  value: Language;
  onChange: (language: Language) => void;
  look?: 'plain' | 'onGreen';
}

/** Names each language in that language, so that whoever needs one can find it. */
export function LanguageChoice(props: Props) {
  const { t } = useTranslation();
  const options = Language.options.map((language) => ({
    value: language,
    label: t('preferences:languageName', { lng: language }),
    language,
  }));
  return <Choice label={t('preferences:language')} options={options} {...props} />;
}
