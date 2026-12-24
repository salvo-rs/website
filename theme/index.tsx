import {
  DocContent,
  HomeBackground,
  HomeFeature,
  HomeFooter,
  HomeHero,
  HomeLayout as OriginalHomeLayout,
} from '@rspress/core/theme-original';

/** The default home page, with the body of `index.mdx` next to the hero text. */
export function HomeLayout() {
  if (import.meta.env.SSG_MD)
    return (
      <>
        <OriginalHomeLayout />
        {'\n\n'}
        <DocContent components={undefined} isOverviewPage />
      </>
    );
  return (
    <>
      <HomeBackground />
      <HomeHero
        image={
          <div className="rp-doc home-example">
            <DocContent components={undefined} isOverviewPage />
          </div>
        }
      />
      <HomeFeature />
      <HomeFooter />
    </>
  );
}

export * from '@rspress/core/theme-original';
