import { useLang } from '@rspress/core/runtime';

/** Adds the locale to a path. The build does this for links in Markdown only. */
export function useLocalPath() {
  const lang = useLang();
  return (path: string) => (lang === 'en' ? path : `/${lang}${path}`);
}
