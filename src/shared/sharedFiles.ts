/**
 * Files shared with CodeCLI from outside a chat, on their way to the session the
 * person chose: the project-workspace module offers them, the composer of that
 * session takes them, also when it opens only afterwards.
 */
const waiting = new Map<string, File[]>();
const listeners = new Set<() => void>();

/** Leaves files for a session's composer. Used by SharePhotosDialog. */
export function offerSharedFiles(sessionId: string, files: File[]): void {
  waiting.set(sessionId, [...(waiting.get(sessionId) ?? []), ...files]);
  listeners.forEach((listener) => listener());
}

/** The files left for a session, once. Used by useChatComposerState. */
export function takeSharedFiles(sessionId: string): File[] {
  const files = waiting.get(sessionId) ?? [];
  waiting.delete(sessionId);
  return files;
}

/** Tells the open composer that files arrived. Used by useChatComposerState. */
export function subscribeToSharedFiles(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
