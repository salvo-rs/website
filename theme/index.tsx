import {
  normalizeHrefInRuntime,
  useLocation,
  usePage,
  useSite,
} from '@rspress/core/runtime';
import { useHoverGroup as useOriginalGroup } from '@rspress/core/theme-original';

export * from '@rspress/core/theme-original';
export { LlmsViewOptions } from './MarkdownActions';

// Rspress 2.0.2 removes the first path segment even when the language
// selector points from the default locale back to itself.
export function useHoverGroup(props: Parameters<typeof useOriginalGroup>[0]) {
  const { site } = useSite();
  const { page } = usePage();
  const { pathname, search } = useLocation();
  const current = site.locales?.find(({ lang }) => lang === site.lang);
  if (
    'items' in props &&
    props.items &&
    current &&
    page.lang === site.lang &&
    page.pageType !== '404' &&
    props.items.length === site.locales?.length &&
    props.items.every((item, i) => item.text === site.locales?.[i].label)
  ) {
    props = {
      ...props,
      items: props.items.map((item) =>
        item.text === current.label
          ? { ...item, link: normalizeHrefInRuntime(pathname + search) }
          : item,
      ),
    };
  }
  return useOriginalGroup(props);
}
