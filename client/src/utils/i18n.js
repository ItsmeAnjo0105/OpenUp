import { usePreferences, currentLanguage } from './preferences';
import fil from './i18n/fil';
import ceb from './i18n/ceb';

// Interface translations. The English text itself is the key, so anything not
// yet translated simply stays in English (never blank). Placeholders use {name}.
//   const t = useT();  t('Log out')  t('Hello, {name}', { name })
// Outside React (e.g. confirm dialogs built in plain functions) use tr().
const DICTS = { fil, ceb };

export function tr(text, vars, lang = currentLanguage()) {
  let s = DICTS[lang]?.[text] || text;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
  return s;
}

export function useT() {
  const { language } = usePreferences();
  return (text, vars) => tr(text, vars, language);
}

// Locale for dates and numbers in the chosen language (falls back to English
// month/day names where the browser has no data for it).
export const dateLocale = (lang = currentLanguage()) => ({ fil: 'fil-PH', ceb: 'ceb-PH' }[lang] || 'en-PH');
