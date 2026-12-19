import type { Nodes, Root } from 'mdast';

/**
 * A path in running text, up to the first space or a character no Windows name
 * has: a drive path, or a home or system path (`~/`, `/Users/`, `/home/`...).
 * Not inside a word or a URL, which the look-behind keeps out.
 */
const DRIVE_PATH = /(?<![\w/\\:.])(?:[A-Za-z]:[\\/](?![\\/])|~[\\/]|\/(?:home|Users|tmp|mnt|opt|srv|root|var|etc)\/)[^\s<>"|?*`]+/g;
const LINE_SUFFIX = /:\d+(?::\d+)?$/;

/**
 * The path an inline code span holds, without its line number, or null. Absolute
 * paths count as they are; a relative one needs a folder and an extension, so
 * that `and/or` or `application/json` stay plain code.
 */
export function readFilePath(code: string): string | null {
  const value = code.trim().replace(LINE_SUFFIX, '');
  if (/[\r\n<>"|?*]/.test(value) || value.includes('://')) return null;
  if (/^[A-Za-z]:[\\/]/.test(value)) return value;
  if (/^(?:~|\/(?:home|Users|tmp|etc|opt|usr|var|mnt|srv|root))[\\/]\S/.test(value)) return value;
  return /^(?:\.{1,2}[\\/])?(?:[\w.@()[\]-]+[\\/])+[\w.@()[\]-]*\.[A-Za-z]\w{0,9}$/.test(value) ? value : null;
}

/**
 * Marks the paths of a message for Markdown's code renderer (`data-file-path`):
 * inline code that is a path, and drive paths in the text, which become inline
 * code. What is inside a link already leads somewhere.
 */
export const remarkFilePaths = () => (tree: Root) => {
  const visit = (node: Nodes) => {
    if (!('children' in node) || node.type === 'link' || node.type === 'linkReference') return;
    node.children = node.children.flatMap((child) => {
      if (child.type === 'inlineCode') {
        const filePath = readFilePath(child.value);
        return [filePath ? { ...child, data: { hProperties: { 'data-file-path': filePath } } } : child];
      }
      if (child.type === 'text') return splitText(child.value) ?? [child];
      visit(child);
      return [child];
    }) as typeof node.children;
  };
  visit(tree);
};

function splitText(text: string): Nodes[] | null {
  const parts: Nodes[] = [];
  let end = 0;
  for (const match of text.matchAll(DRIVE_PATH)) {
    // The punctuation of the sentence is not part of the path.
    const value = match[0].replace(/[.,;:!)\]}'’»]+$/, '');
    if (match.index > end) parts.push({ type: 'text', value: text.slice(end, match.index) });
    parts.push({ type: 'inlineCode', value, data: { hProperties: { 'data-file-path': value.replace(LINE_SUFFIX, '') } } } as Nodes);
    end = match.index + value.length;
  }
  if (parts.length === 0) return null;
  if (end < text.length) parts.push({ type: 'text', value: text.slice(end) });
  return parts;
}
