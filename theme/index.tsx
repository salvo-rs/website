import { Head, useLocation } from '@rspress/core/runtime';
import {
  Layout as OriginalLayout,
  type LayoutProps,
} from '@rspress/core/theme-original';
import { shareImage, shareUrl } from '../utils/share';

export * from '@rspress/core/theme-original';
export { HomeLayout } from './home/HomeLayout';
export { LlmsViewOptions } from './MarkdownActions';

export function Layout(props: LayoutProps) {
  const { pathname } = useLocation();
  return (
    <OriginalLayout
      {...props}
      top={
        <>
          <Head>
            <meta property="og:url" content={shareUrl(pathname)} />
            <meta property="og:image" content={shareImage} />
          </Head>
          {props.top}
        </>
      }
    />
  );
}
