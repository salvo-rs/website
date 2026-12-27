import { useI18n } from '@rspress/core/runtime';
import { IconDown, SvgWrapper, useMdUrl } from '@rspress/core/theme-original';
import { useId, useRef, useState } from 'react';
import './MarkdownActions.css';

export function LlmsViewOptions() {
  const t = useI18n<{ markdownActions: string }>();
  const { pathname } = useMdUrl();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const label = t('markdownActions');
  const url = open ? new URL(pathname, window.location.origin).href : '';
  const q = `Read ${url}, I want to ask questions about it.`;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  // Native buttons and links form a disclosure with ordinary Tab navigation.
  return (
    <div
      className="markdown-actions"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="rp-llms-button"
        aria-label={label}
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <SvgWrapper icon={IconDown} aria-hidden="true" />
      </button>
      <div id={id} role="group" aria-label={label} hidden={!open}>
        {open && (
          <>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(url);
                close();
              }}
            >
              {t('copyMarkdownLinkText')}
            </button>
            <a href={url} target="_blank" rel="noopener noreferrer">
              {t('viewMarkdownText')}
            </a>
            <a
              href={`https://chatgpt.com/?${new URLSearchParams({ hints: 'search', q })}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('openInText', { name: 'ChatGPT' })}
            </a>
            <a
              href={`https://claude.ai/new?${new URLSearchParams({ q })}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('openInText', { name: 'Claude' })}
            </a>
          </>
        )}
      </div>
    </div>
  );
}
