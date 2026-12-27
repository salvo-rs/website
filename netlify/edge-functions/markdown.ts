// Serves the Markdown version of a page to clients that ask for it with
// `Accept: text/markdown`, which many AI agents send.
import { markdownPath } from '../../scripts/lib/markdown-path.mjs';

export default (request: Request) => {
  const url = new URL(request.url);
  const path = markdownPath(url.pathname);
  if (!path) return;
  // Not `new URL(path, url)`: a path like `//example.com/page` would leave the site.
  url.pathname = path;
  return url;
};

export const config = {
  path: '/*',
  header: { accept: 'text/markdown' },
  onError: 'bypass',
};
