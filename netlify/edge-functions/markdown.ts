// Serves the Markdown version of a page to clients that ask for it with
// `Accept: text/markdown`, which many AI agents send.
import { markdownPath } from '../../scripts/lib/markdown-path.mjs';

export default (request: Request) => {
  const url = new URL(request.url);
  const path = markdownPath(url.pathname);
  return path ? new URL(path, url) : undefined;
};

export const config = {
  path: '/*',
  method: ['GET', 'HEAD'],
  header: { accept: 'text/markdown' },
  onError: 'bypass',
};
