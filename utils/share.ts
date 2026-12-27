const origin = 'https://salvo.rs/';

export const shareImage = new URL('images/logo-text-h.png', origin).href;

// Rspress passes extensionless routes during static rendering and HTML
// filenames during client navigation. Share the same public URL in both cases.
export function shareUrl(path: string) {
  const page =
    path.endsWith('/') || path.endsWith('.html') ? path : path + '.html';
  return new URL(page.replace(/\/index\.html$/, '/'), origin).href;
}
