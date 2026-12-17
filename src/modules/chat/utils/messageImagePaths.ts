import type { ChatMessage } from '@/shared/types';

/**
 * Finds the image files a chat message names, for the thumbnail strip under
 * it. Claude refers to the screenshots, renders and before/after comparisons
 * it makes by path, in prose, in backticks, in markdown links, or as a tool's
 * file argument; those paths may be absolute (Windows or POSIX) or relative to
 * the project. Also the base of the media paths (messageMediaPaths.ts).
 */

const MAX_PREVIEWS = 6;

const IMAGE_EXTENSION = String.raw`\.(?:png|jpe?g|gif|webp)`;

export type PathPatterns = { whole: RegExp; inline: RegExp };

/**
 * The two patterns that find a path ending in the given extension (a regex
 * source such as `\.(?:png|gif)`): `whole` for a value that is one path (spaces
 * allowed: backtick and link contents), `inline` for a path inside running
 * text (no spaces, not the tail of a longer word or path, and ending at the
 * extension: `a.png.bak` is not `a.png`). Shared with the media paths.
 */
export function buildPathPatterns(extension: string): PathPatterns {
  return {
    whole: new RegExp(String.raw`^(?:[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])?[^\r\n\t<>"|*?]*${extension}$`, 'i'),
    inline: new RegExp(
      String.raw`(?<![\w\\/.:~%-])(?:[A-Za-z]:[\\/]|\.{1,2}[\\/])?[^\s"'\`<>|*?()[\]{}]*?${extension}(?![\w-]|\.\w)`,
      'gi',
    ),
  };
}

const IMAGE_PATTERNS = buildPathPatterns(IMAGE_EXTENSION);
const BACKTICK_SPAN = /`([^`\r\n]+)`/g;
/** `[text](target)` and `[text](<target with spaces>)`; the leading `!` of an image is captured to tell them apart. */
const MARKDOWN_LINK = /(!?)\[[^\]\r\n]*\]\(\s*(?:<([^>\r\n]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)/g;
/** Where the composer stores what the person attaches (as a `comparisonKey`): their own message already shows it. */
const ATTACHMENT_FOLDER = /\/\.(?:codecli|cloudcli)\/assets\//;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Tool inputs that hold the one file a tool works on. */
const FILE_INPUT_KEYS = ['file_path', 'path', 'filePath', 'image_path'];

/** `file:///C:/x.png` and `file:///tmp/x.png` are the paths `C:/x.png` and `/tmp/x.png`. */
export const stripFileScheme = (value: string): string =>
  value.replace(/file:\/\/\/(?=[A-Za-z]:)/gi, '').replace(/file:\/\//gi, '');

/** One spelling per file: forward slashes, no leading `./`, case-insensitive. */
export const comparisonKey = (value: string): string =>
  value.trim().replace(/\\+/g, '/').replace(/^(?:\.\/)+/, '').toLowerCase();

export const isLocalPath = (value: string, patterns: PathPatterns): boolean =>
  !URL_SCHEME.test(value) && !value.startsWith('data:') && patterns.whole.test(value);

/** The image paths a piece of text names, in order of appearance, each once. */
export function extractImagePaths(text: string): string[] {
  return extractLocalPaths(text, IMAGE_PATTERNS);
}

/** The local paths a piece of text names (per `patterns`), in order of appearance, each once. */
export function extractLocalPaths(text: string, patterns: PathPatterns): string[] {
  const found: Array<{ index: number; path: string }> = [];
  let remaining = stripFileScheme(text);

  // Spans that may hold spaces are read whole first, then blanked out so the
  // inline scan does not find their pieces again.
  const takeWhole = (pattern: RegExp, pick: (match: RegExpExecArray) => string | undefined) => {
    remaining = remaining.replace(pattern, (...args) => {
      const match = args.slice(0, -2) as unknown as RegExpExecArray;
      const index = args[args.length - 2] as number;
      const candidate = pick(match)?.trim();
      if (candidate && isLocalPath(candidate, patterns)) {
        found.push({ index, path: candidate });
        return ' '.repeat(match[0].length);
      }
      return match[0];
    });
  };
  takeWhole(MARKDOWN_LINK, (match) => match[2] ?? match[3]);
  takeWhole(BACKTICK_SPAN, (match) => match[1]);

  for (const match of remaining.matchAll(patterns.inline)) {
    if (!URL_SCHEME.test(match[0])) {
      found.push({ index: match.index ?? 0, path: match[0] });
    }
  }

  const seen = new Set<string>();
  return found
    .sort((left, right) => left.index - right.index)
    .map(({ path }) => path)
    .filter((path) => {
      const key = comparisonKey(path);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

/** Sources of `![alt](src)` images, which the markdown renderer already draws inline. */
const markdownImageSources = (text: string): string[] =>
  [...stripFileScheme(text).matchAll(MARKDOWN_LINK)]
    .filter((match) => match[1] === '!')
    .map((match) => (match[2] ?? match[3] ?? '').trim());

export const toolResultText = (message: ChatMessage): string => {
  const result = message.toolResult;
  if (!result || result.isError) {
    return '';
  }
  return typeof result.content === 'string' ? result.content : '';
};

export const toolInputPaths = (input: unknown, patterns: PathPatterns = IMAGE_PATTERNS): string[] => {
  if (!input || typeof input !== 'object') {
    return [];
  }
  const record = input as Record<string, unknown>;
  return FILE_INPUT_KEYS
    .map((key) => record[key])
    .filter((value): value is string => typeof value === 'string' && isLocalPath(value.trim(), patterns))
    .map((value) => value.trim());
};

/**
 * A command's images, those that say their folder first: a bare name is often
 * a row of a folder listing, which names nothing in the project's root, and
 * must not take the place of one that can be shown.
 */
const fullPathsFirst = (paths: string[]): string[] => {
  const namesItsFolder = (value: string) => /[\\/]/.test(value);
  return [...paths.filter(namesItsFolder), ...paths.filter((value) => !namesItsFolder(value))];
};

/**
 * The images to preview under one transcript row: what an assistant reply
 * names, or what a tool call works on and reports back. At most six, each
 * once, and none that the reply's markdown already shows inline or that the
 * person attached.
 */
export function collectMessageImagePaths(message: ChatMessage): string[] {
  if (message.type !== 'assistant' || message.isThinking) {
    return [];
  }

  const text = message.isToolUse ? '' : String(message.content || '');
  const candidates = message.isToolUse
    ? [...toolInputPaths(message.toolInput), ...fullPathsFirst(extractImagePaths(toolResultText(message)))]
    : extractImagePaths(text);

  const seen = new Set(markdownImageSources(text).map(comparisonKey));
  const paths: string[] = [];
  for (const candidate of candidates) {
    const key = comparisonKey(candidate);
    if (seen.has(key) || ATTACHMENT_FOLDER.test(key)) {
      continue;
    }
    seen.add(key);
    paths.push(candidate);
    if (paths.length === MAX_PREVIEWS) {
      break;
    }
  }
  return paths;
}
