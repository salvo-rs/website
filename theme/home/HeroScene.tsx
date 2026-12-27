import {
  normalizeHrefInRuntime,
  useDark,
  useLang,
} from '@rspress/core/runtime';
import { Link } from '@rspress/core/theme-original';
import { useEffect, useRef, useState } from 'react';
import type { HoopNode, HeroScene as Scene } from './scene';
import { useLocalPath } from './useLocalPath';

// The router of the first program on the home page. Three middleware are on the
// root, the others on the inner router that `via` refers to.
const HOOPS: (HoopNode & { name: string; link: string })[] = [
  {
    name: 'log_duration',
    link: '/guide/concepts/middleware',
    runs: ['before', 'after'],
  },
  {
    name: 'set_nosniff',
    link: '/guide/concepts/middleware',
    runs: ['after'],
  },
  {
    name: 'require_login',
    link: '/guide/concepts/middleware',
    runs: ['before'],
    rejects: 401,
  },
  {
    name: 'max_concurrency',
    link: '/guide/features/concurrency-limiter',
    runs: ['before', 'after'],
    rejects: 429,
    on: 'articles',
  },
  {
    name: 'load_article',
    link: '/guide/concepts/depot',
    runs: ['before'],
    rejects: 404,
    on: 'id',
  },
  {
    name: 'Compression',
    link: '/guide/features/compression',
    runs: ['after'],
    on: 'files',
  },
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
    statuses: [200],
    via: ['articles', 'id'],
  },
  {
    method: 'DELETE',
    path: '/articles/{id}',
    link: '/guide/topics/handle-error',
    statuses: [204],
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
    via: ['files'],
  },
];

const TEXT = {
  en: {
    label:
      'Example router: three middleware around all routes, three more around inner routers, and six handlers',
    before: 'before',
    after: 'after',
    legend: { before: 'Request', after: 'Response', rejected: 'Rejected' },
    fire: 'Fire a salvo',
    pause: 'Pause',
    play: 'Play',
  },
  'zh-hans': {
    label:
      '示例 Router：三个中间件包住所有路由，另外三个嵌套在内层 Router 上，共六个 Handler',
    before: '前',
    after: '后',
    legend: { before: '请求', after: '响应', rejected: '拒绝' },
    fire: '齐射一轮',
    pause: '暂停',
    play: '播放',
  },
};

/** The animated router behind the hero. Purely decorative apart from its links. */
export function HeroScene() {
  const text = TEXT[useLang() as keyof typeof TEXT] ?? TEXT.en;
  const localPath = useLocalPath();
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
          hoops: HOOPS,
          hoopLabels: all('[data-hoop]'),
          tree: ROUTES,
          routeLabels: all('[data-route]'),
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
      {HOOPS.map(({ name, link, runs }) => (
        <span className="hero-label hero-label--hoop" data-hoop key={name}>
          <Link href={normalizeHrefInRuntime(localPath(link))}>{name}</Link>
          <span className="hero-label__runs">
            {runs.map((when) => (
              <span data-runs={when} key={when}>
                {text[when]}
              </span>
            ))}
          </span>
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
          <Link href={normalizeHrefInRuntime(localPath(link))}>
            <span className="hero-label__method">{method}</span> {path}
          </Link>
          <span aria-hidden="true" data-status="" />
        </span>
      ))}
      <div className="hero-controls">
        <ul className="hero-legend">
          {Object.entries(text.legend).map(([kind, name]) => (
            <li data-kind={kind} key={kind}>
              {name}
            </li>
          ))}
        </ul>
        {state === 'moving' && (
          <>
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
          </>
        )}
      </div>
    </div>
  );
}
