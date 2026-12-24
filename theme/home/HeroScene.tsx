import { useDark, useLang } from '@rspress/core/runtime';
import { Link } from '@rspress/core/theme-original';
import { useEffect, useRef, useState } from 'react';
import type { HeroScene as Scene } from './scene';

// The router of the first program on the home page.
const HOOPS = [
  { name: 'Logger', link: '/guide/features/logging' },
  { name: 'max_concurrency', link: '/guide/features/concurrency-limiter' },
  { name: 'require_login', link: '/guide/concepts/middleware' },
];
const ROUTES = [
  {
    method: 'GET',
    path: '/articles',
    link: '/guide/concepts/router',
    statuses: [200],
    via: ['articles'],
  },
  {
    method: 'POST',
    path: '/articles',
    link: '/guide/concepts/extractors',
    statuses: [201, 201, 201, 400],
    via: ['articles'],
  },
  {
    method: 'GET',
    path: '/articles/{id}',
    link: '/guide/concepts/handler',
    statuses: [200, 200, 200, 404],
    via: ['articles', 'id'],
  },
  {
    method: 'DELETE',
    path: '/articles/{id}',
    link: '/guide/topics/handle-error',
    statuses: [204, 204, 404],
    via: ['articles', 'id'],
  },
  {
    method: 'GET',
    path: '/chat',
    link: '/guide/features/websocket',
    statuses: [101],
    via: [],
  },
  {
    method: 'GET',
    path: '/files/{**path}',
    link: '/guide/features/serve-static',
    statuses: [200, 200, 304],
    via: [],
  },
];

const TEXT = {
  en: {
    label: 'Example router with three middleware and six handlers',
    fire: 'Fire a salvo',
    pause: 'Pause',
    play: 'Play',
  },
  'zh-hans': {
    label: '示例 Router：三个中间件和六个 Handler',
    fire: '齐射一轮',
    pause: '暂停',
    play: '播放',
  },
};

/** The animated router behind the hero. Purely decorative apart from its links. */
export function HeroScene() {
  const text = TEXT[useLang() as keyof typeof TEXT] ?? TEXT.en;
  const dark = useDark();
  const initialDark = useRef(dark);
  initialDark.current = dark;
  const root = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>(null);
  const [state, setState] = useState<'loading' | 'still' | 'moving' | 'none'>(
    'loading',
  );
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    let disposed = false;
    const all = (selector: string) => [
      ...root.current!.querySelectorAll<HTMLElement>(selector),
    ];
    import('./scene')
      .then(({ createScene }) => {
        if (disposed) return;
        const reducedMotion = matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches;
        scene.current = createScene({
          canvas: root.current!.querySelector('canvas')!,
          hoops: all('[data-hoop]'),
          routes: all('[data-route]'),
          tree: ROUTES,
          dark: initialDark.current,
          reducedMotion,
        });
        setState(reducedMotion ? 'still' : 'moving');
      })
      // Without WebGL the page works without the picture.
      .catch(() => !disposed && setState('none'));
    return () => {
      disposed = true;
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => scene.current?.setDark(dark), [dark]);

  return (
    <div
      className="hero-scene"
      role="group"
      aria-label={text.label}
      data-state={state}
      ref={root}
    >
      <canvas
        aria-hidden="true"
        onClick={() => playing && scene.current?.fire()}
      />
      {HOOPS.map(({ name, link }) => (
        <span className="hero-label hero-label--hoop" data-hoop key={name}>
          <Link href={link}>{name}</Link>
          <span aria-hidden="true" data-status="" />
        </span>
      ))}
      {ROUTES.map(({ method, path, link }, index) => (
        <span
          className="hero-label"
          data-route
          key={method + path}
          onPointerEnter={() => scene.current?.focus(index)}
          onPointerLeave={() => scene.current?.focus(null)}
          onFocus={() => scene.current?.focus(index)}
          onBlur={() => scene.current?.focus(null)}
        >
          <Link href={link}>
            <span className="hero-label__method">{method}</span> {path}
          </Link>
          <span aria-hidden="true" data-status="" />
        </span>
      ))}
      {state === 'moving' && (
        <div className="hero-controls">
          <button
            type="button"
            disabled={!playing}
            onClick={() => scene.current?.fire()}
          >
            {text.fire}
          </button>
          <button
            type="button"
            onClick={() => {
              scene.current?.setPlaying(!playing);
              setPlaying(!playing);
            }}
          >
            {playing ? text.pause : text.play}
          </button>
        </div>
      )}
    </div>
  );
}
