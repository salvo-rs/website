import { normalizeHrefInRuntime, useFrontmatter } from '@rspress/core/runtime';
import {
  Button,
  DocContent,
  HomeBackground,
  HomeFooter,
  Link,
} from '@rspress/core/theme-original';
import {
  Children,
  type ComponentProps,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useState,
} from 'react';
import salvo from '../../salvo.json';
import { HeroScene } from './HeroScene';
import { useLocalPath } from './useLocalPath';
import './home.css';

const INSTALL = `cargo add salvo@${salvo.version}`;

function Install() {
  const [copied, setCopied] = useState(false);
  return (
    <p className="home-install">
      <button
        type="button"
        data-copied={copied || undefined}
        aria-label={`Copy: ${INSTALL}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(INSTALL);
          } catch {
            return; // Not allowed. The text can still be selected.
          }
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        }}
      >
        <code>{INSTALL}</code>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          {copied ? (
            <path d="m3 8.5 3.2 3.2L13 5" />
          ) : (
            <path d="M5.5 5.5v-3h8v8h-3m-8-5h8v8h-8z" />
          )}
        </svg>
      </button>
      <Link
        href={`https://github.com/salvo-rs/salvo/releases/tag/v${salvo.version}`}
      >
        {salvo.version}
      </Link>
      <span>Rust {salvo.msrv}+</span>
    </p>
  );
}

function Hero() {
  const localPath = useLocalPath();
  const { hero } = useFrontmatter().frontmatter;
  return (
    <header className="home-hero">
      <HeroScene />
      <div className="home-hero__text">
        <h1>
          <span>{hero?.name}</span> {hero?.text}
        </h1>
        <p>{hero?.tagline}</p>
        <div className="home-hero__actions">
          {hero?.actions?.map(({ link, text, theme }) => (
            <Button
              key={link}
              type="a"
              href={normalizeHrefInRuntime(localPath(link))}
              theme={theme}
            >
              {text}
            </Button>
          ))}
        </div>
        <Install />
      </div>
    </header>
  );
}

const Heading = ({ id, children }: ComponentProps<'h2'>) => (
  <h2 id={id}>{children}</h2>
);

/** Puts the text of each section on the left and its code or list on the right. */
function Sections({ children }: { children: ReactElement }) {
  // MDX passes the page to its wrapper as one component. Calling it gives the
  // elements of the page.
  const Page = children.type as (
    props: unknown,
  ) => ReactElement<{ children: ReactNode }>;
  const elements = Children.toArray(Page(children.props).props.children).filter(
    isValidElement,
  );
  const sections: { text: ReactElement[]; aside: ReactElement[] }[] = [];
  for (const element of elements) {
    if (element.type === Heading) sections.push({ text: [], aside: [] });
    const section = sections[sections.length - 1];
    const isText = element.type === Heading || element.type === Paragraph;
    section?.[isText ? 'text' : 'aside'].push(element);
  }
  return sections.map(({ text, aside }, index) => (
    <section className="home-section" key={index}>
      <div className="home-section__text">{text}</div>
      <div className="home-section__aside">{aside}</div>
    </section>
  ));
}
const Paragraph = (props: ComponentProps<'p'>) => <p {...props} />;

const COMPONENTS = { h2: Heading, p: Paragraph, wrapper: Sections };

/** The hero in the Markdown version of the page. */
function HeroMarkdown() {
  const { hero } = useFrontmatter().frontmatter;
  const localPath = useLocalPath();
  const links = hero?.actions?.map(
    ({ link, text }) => `[${text}](${localPath(link)}.md)`,
  );
  return `# ${hero?.name}\n\n${hero?.text}\n\n> ${hero?.tagline}\n\n${links?.join(' | ')}\n\n`;
}

export function HomeLayout() {
  if (import.meta.env.SSG_MD)
    return (
      <>
        <HeroMarkdown />
        <DocContent components={undefined} isOverviewPage />
      </>
    );
  return (
    <>
      <HomeBackground />
      <Hero />
      <div className="rp-doc home-body">
        <DocContent components={COMPONENTS} isOverviewPage />
      </div>
      <HomeFooter />
    </>
  );
}
