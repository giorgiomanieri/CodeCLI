import {
  buildPathPatterns,
  comparisonKey,
  extractLocalPaths,
  stripFileScheme,
  toolInputPaths,
  toolResultText,
} from '@/modules/chat/utils/messageImagePaths';
import type { ChatMessage } from '@/shared/types';

/**
 * Finds the audio and video files a chat message names, for the players under
 * it. Same ways of naming as images (local paths in prose, backticks, markdown
 * links, a tool's file argument), plus direct http(s) links, which the player
 * loads as they are. Local paths load through the session media route.
 */

export type MediaKind = 'audio' | 'video';
export type MessageMedia = {
  kind: MediaKind;
  /** A local path (resolved by the server) or, when `remote`, a web URL. */
  path: string;
  remote: boolean;
};

const MAX_PLAYERS = 6;

const AUDIO_EXTENSION = String.raw`\.(?:mp3|wav|ogg|m4a|aac|flac|opus)`;
const MEDIA_EXTENSION = String.raw`\.(?:mp3|wav|ogg|m4a|aac|flac|opus|mp4|webm|mov|m4v)`;

const MEDIA_PATTERNS = buildPathPatterns(MEDIA_EXTENSION);
/** A web URL whose path ends in a media extension; a query string may follow. */
const MEDIA_URL = new RegExp(
  String.raw`https?://[^\s"'\`<>()[\]{}|]*?${MEDIA_EXTENSION}(?:\?[^\s"'\`<>()[\]{}|]*)?(?![\w-]|\.\w)`,
  'gi',
);
const AUDIO_NAME = new RegExp(`${AUDIO_EXTENSION}$`, 'i');

/** Audio or video, by the extension of a path or of a URL's path. */
export function mediaKindOf(pathOrUrl: string): MediaKind {
  return AUDIO_NAME.test(pathOrUrl.replace(/[?#].*$/, '')) ? 'audio' : 'video';
}

/** The last segment of a path or URL, for the player's title. */
export function mediaFileName(pathOrUrl: string): string {
  const withoutQuery = pathOrUrl.replace(/[?#].*$/, '');
  const name = withoutQuery.split(/[\\/]/).filter(Boolean).pop() ?? withoutQuery;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Local media paths and direct media URLs a piece of text names, in order of appearance, each once. */
export function extractMedia(text: string): MessageMedia[] {
  const clean = stripFileScheme(text);
  const found: Array<{ index: number; media: MessageMedia }> = [];

  for (const match of clean.matchAll(MEDIA_URL)) {
    found.push({ index: match.index ?? 0, media: { kind: mediaKindOf(match[0]), path: match[0], remote: true } });
  }
  // Local paths: web URLs are ignored by the shared scan, so they are not found twice.
  for (const localPath of extractLocalPaths(clean, MEDIA_PATTERNS)) {
    found.push({ index: clean.indexOf(localPath), media: { kind: mediaKindOf(localPath), path: localPath, remote: false } });
  }

  return found.sort((left, right) => left.index - right.index).map(({ media }) => media);
}

/**
 * The players to show under one transcript row: what an assistant reply names,
 * or what a tool call works on and reports back. At most six, each once.
 */
export function collectMessageMedia(message: ChatMessage): MessageMedia[] {
  if (message.type !== 'assistant' || message.isThinking) {
    return [];
  }

  const candidates: MessageMedia[] = message.isToolUse
    ? [
      ...toolInputPaths(message.toolInput, MEDIA_PATTERNS)
        .map((path) => ({ kind: mediaKindOf(path), path, remote: false })),
      ...extractMedia(toolResultText(message)),
    ]
    : extractMedia(String(message.content || ''));

  const seen = new Set<string>();
  const media: MessageMedia[] = [];
  for (const candidate of candidates) {
    const key = comparisonKey(candidate.path);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    media.push(candidate);
    if (media.length === MAX_PLAYERS) {
      break;
    }
  }
  return media;
}
