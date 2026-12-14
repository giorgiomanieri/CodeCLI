import { createReadStream, type ReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';
import { sessionsService } from '@/modules/providers/index.js';

/** Image types the chat previews; svg is left out on purpose (it can carry script). */
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/** Audio and video the chat plays; they are streamed with Range support, so there is no size cap. */
const MEDIA_CONTENT_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
};

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/** Characters that, right before a mention, mean it is only the tail of a longer path or word. */
const PATH_CHARACTER_BEFORE = /[\w.\-/~%]/;
/** Characters that, right after a mention, mean the name goes on (`a.png` inside `a.pngx`). */
const NAME_CHARACTER_AFTER = /[\w\-]/;

type SessionImagesDependencies = {
  /** The session's project path; null when it has none, undefined when there is no such session. */
  getSessionProjectPath: (sessionId: string) => string | null | undefined;
  /** Every message of the session's transcript, in any shape: all string values are searched. */
  loadSessionMessages: (sessionId: string) => Promise<unknown[]>;
  /**
   * A subagent's transcript, for a subagent view (its key is `<session>::agent::<agent>`). Without
   * it such a key names no session.
   */
  loadSubagentMessages?: (sessionId: string, agentId: string) => Promise<unknown[]>;
  /**
   * What changes whenever the session's transcript does (its file, size and mtime). While it
   * stays the same the transcript text is reused: a media player asks for many Range pieces of
   * one file. Null (or no function): read every time.
   */
  getTranscriptVersion?: (sessionId: string) => Promise<string | null>;
};

const SUBAGENT_KEY_SEPARATOR = '::agent::';
const TRANSCRIPT_CACHE_LIMIT = 8;

/** The session and agent a subagent view's key names, or null for an ordinary session id. */
function parseSubagentKey(key: string): { sessionId: string; agentId: string } | null {
  const index = key.indexOf(SUBAGENT_KEY_SEPARATOR);
  if (index <= 0) return null;
  const agentId = key.slice(index + SUBAGENT_KEY_SEPARATOR.length);
  return agentId ? { sessionId: key.slice(0, index), agentId } : null;
}

type SessionImageLookup =
  | { status: 'unsupported_type' }
  | { status: 'not_found' }
  | { status: 'found'; contentType: string; size: number; open: () => ReadStream };

type SessionMediaLookup =
  | { status: 'unsupported_type' }
  | { status: 'not_found' }
  | { status: 'found'; contentType: string; filePath: string };

type NamedFileLookup =
  | { status: 'unsupported_type' }
  | { status: 'not_found' }
  | { status: 'found'; contentType: string; realPath: string; size: number };

/** Paths compare by content, not spelling: one separator, no repeats, and case-insensitive on Windows. */
function toComparablePath(value: string): string {
  const unified = value.replace(/\\+/g, '/').replace(/\/{2,}/g, '/');
  return process.platform === 'win32' ? unified.toLowerCase() : unified;
}

/** Every string inside the messages, one per line, so a path in a tool input counts as much as one in prose. */
function collectTranscriptText(messages: unknown[]): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      parts.push(value);
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) {
      return;
    }
    seen.add(value);
    for (const child of Array.isArray(value) ? value : Object.values(value)) {
      visit(child);
    }
  };
  visit(messages);
  return parts.join('\n');
}

/** True when `candidate` appears in `haystack` as a whole path, not as the tail of a longer one. */
function mentionsPath(haystack: string, candidate: string): boolean {
  if (!candidate) {
    return false;
  }
  let index = haystack.indexOf(candidate);
  while (index !== -1) {
    const before = index > 0 ? haystack[index - 1] : '';
    const after = haystack[index + candidate.length] ?? '';
    if (!PATH_CHARACTER_BEFORE.test(before) && !NAME_CHARACTER_AFTER.test(after)) {
      return true;
    }
    index = haystack.indexOf(candidate, index + 1);
  }
  return false;
}

/**
 * Builds the lookups behind `GET /api/session-images` (and its `/media`
 * sibling). Dependencies are injected so the route tests run without a
 * database or provider transcripts.
 *
 * Used by this module's route (with the real session store) and its tests.
 */
export function createSessionImagesService(dependencies: SessionImagesDependencies) {
  /** The comparable transcript text per session, with the version it was read at. */
  const transcriptCache = new Map<string, { version: string; text: string }>();

  async function readComparableTranscript(sessionId: string): Promise<string> {
    const subagent = parseSubagentKey(sessionId);
    const load = () => (subagent
      ? (dependencies.loadSubagentMessages?.(subagent.sessionId, subagent.agentId) ?? Promise.resolve([]))
      : dependencies.loadSessionMessages(sessionId));
    const version = subagent ? null : await dependencies.getTranscriptVersion?.(sessionId) ?? null;
    if (version !== null) {
      const cached = transcriptCache.get(sessionId);
      if (cached && cached.version === version) return cached.text;
    }
    const text = toComparablePath(collectTranscriptText(await load()));
    if (version !== null) {
      transcriptCache.delete(sessionId);
      transcriptCache.set(sessionId, { version, text });
      if (transcriptCache.size > TRANSCRIPT_CACHE_LIMIT) {
        transcriptCache.delete(transcriptCache.keys().next().value as string);
      }
    }
    return text;
  }

  /**
   * Finds a file a session's transcript names. The path is resolved (relative
   * against the session's project) and normalized; it is served only when it
   * has one of the allowed extensions, is a regular file, and the transcript
   * contains the path as asked or its normalized form. That last rule is what
   * keeps this from being a generic file reader.
   */
  async function findNamedFile(
    sessionId: string,
    requestedPath: string,
    contentTypes: Record<string, string>,
  ): Promise<NamedFileLookup> {
    const contentType = contentTypes[path.extname(requestedPath).toLowerCase()];
    if (!contentType) {
      return { status: 'unsupported_type' };
    }

    const subagent = parseSubagentKey(sessionId);
    if (subagent && !dependencies.loadSubagentMessages) {
      return { status: 'not_found' };
    }
    const projectPath = dependencies.getSessionProjectPath(subagent ? subagent.sessionId : sessionId);
    if (projectPath === undefined) {
      return { status: 'not_found' };
    }
    if (!path.isAbsolute(requestedPath) && !projectPath) {
      return { status: 'not_found' };
    }
    const resolvedPath = path.isAbsolute(requestedPath)
      ? path.normalize(requestedPath)
      : path.resolve(projectPath as string, requestedPath);

    const transcript = await readComparableTranscript(sessionId);
    const isMentioned = [requestedPath.trim(), resolvedPath]
      .some((candidate) => mentionsPath(transcript, toComparablePath(candidate)));
    if (!isMentioned) {
      return { status: 'not_found' };
    }

    try {
      // A link named like an allowed file must also point at one.
      const realPath = await realpath(resolvedPath);
      if (!contentTypes[path.extname(realPath).toLowerCase()]) {
        return { status: 'not_found' };
      }
      const info = await stat(realPath);
      if (!info.isFile()) {
        return { status: 'not_found' };
      }
      return { status: 'found', contentType, realPath, size: info.size };
    } catch {
      return { status: 'not_found' };
    }
  }

  return {
    /** An image the transcript names: a regular file of at most 25 MB. */
    async findSessionImage(sessionId: string, requestedPath: string): Promise<SessionImageLookup> {
      const lookup = await findNamedFile(sessionId, requestedPath, IMAGE_CONTENT_TYPES);
      if (lookup.status !== 'found') {
        return lookup;
      }
      if (lookup.size > MAX_IMAGE_BYTES) {
        return { status: 'not_found' };
      }
      const { realPath } = lookup;
      return { status: 'found', contentType: lookup.contentType, size: lookup.size, open: () => createReadStream(realPath) };
    },

    /** An audio or video file the transcript names; the route streams it with Range support. */
    async findSessionMedia(sessionId: string, requestedPath: string): Promise<SessionMediaLookup> {
      const lookup = await findNamedFile(sessionId, requestedPath, MEDIA_CONTENT_TYPES);
      return lookup.status === 'found'
        ? { status: 'found', contentType: lookup.contentType, filePath: lookup.realPath }
        : lookup;
    },
  };
}

/** The lookup's public shape, for the route factory. */
export type SessionImagesService = ReturnType<typeof createSessionImagesService>;

/** The service the server mounts, reading sessions and their history through the providers module. */
export const sessionImagesService = createSessionImagesService({
  getSessionProjectPath: (sessionId) => {
    const session = sessionsDb.getSessionById(sessionId);
    return session ? (session.project_path ?? null) : undefined;
  },
  loadSessionMessages: async (sessionId) =>
    (await sessionsService.fetchHistory(sessionId, { limit: null, offset: 0 })).messages,
  loadSubagentMessages: async (sessionId, agentId) => {
    try {
      return await sessionsService.fetchSubagentMessages(sessionId, agentId);
    } catch {
      return [];
    }
  },
  getTranscriptVersion: async (sessionId) => {
    const jsonlPath = sessionsDb.getSessionById(sessionId)?.jsonl_path;
    if (!jsonlPath) return null;
    try {
      const info = await stat(jsonlPath);
      return `${jsonlPath}:${info.size}:${info.mtimeMs}`;
    } catch {
      return null;
    }
  },
});
