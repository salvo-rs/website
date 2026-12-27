// Pages that are the `index` of a directory. All others are `<name>.md`.
const DIRECTORY = /^(\/zh-hans)?(\/guide(\/(concepts|topics|features))?)?$/;

/**
 * Path of the Markdown file for a page, or `undefined` if the path is not a
 * page (it already has another extension). A slash at the end does not matter,
 * because this runs before the host redirects to the canonical URL.
 *
 * @param {string} pathname
 * @returns {string | undefined}
 */
export function markdownPath(pathname) {
  const path = pathname.replace(/\/+$/, '').replace(/\.html$/, '');
  if (DIRECTORY.test(path)) return `${path}/index.md`;
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.includes('.') ? undefined : `${path}.md`;
}
