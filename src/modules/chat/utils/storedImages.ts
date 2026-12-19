import type { ChatImage } from '@/shared/types';

/** A picture the composer uploaded: the terminal takes it as a plain path inside the message, its spaces escaped. */
const STORED_IMAGE = /(^|\s)((?:[A-Za-z]:|\/)(?:\\ |[^\s])*?[\\/]\.(?:codecli|cloudcli)[\\/]assets[\\/](?:\\ |[^\s\\/])+\.(?:png|jpe?g|gif|webp|bmp|svg|avif))(?=\s|$)/gi;

/** Splits a user's message into its text and the uploaded pictures it names by path. */
function splitStoredImages(content: string): { text: string; images: ChatImage[] } {
  const images: ChatImage[] = [];
  const text = content.replace(STORED_IMAGE, (_match, _before: string, escapedPath: string) => {
    const path = escapedPath.replace(/\\ /g, ' ');
    // Stored as "<time>-<random>-<original name>".
    const name = (path.split(/[\\/]/).pop() ?? path).replace(/^\d+-\d+-/, '');
    images.push({ path, name });
    return '';
  });
  return images.length > 0 ? { text: text.trim(), images } : { text: content, images };
}

/** What Claude Code writes in place of a picture it attached itself. */
const IMAGE_PLACEHOLDER = /\[Image #\d+\]\s*/g;

/**
 * The handoff the server puts in front of a session's first prompt after it
 * moved to another agent (prefixHandoff in the server's websocket module).
 * Its shape must match that function's.
 */
const HANDOFF_PREFIX = /^<handoff from="([a-z]+)">\n([\s\S]*?)\n<\/handoff>(?:\n\n|$)/;

/**
 * A user's message as text and pictures, whether the pictures are attached or named by path. The same
 * message reads alike in its two forms: the path the composer sent, and the `[Image #1]` with the
 * picture attached that Claude makes of a path sent alone. A handoff in front of the message is
 * returned apart, so the text is what the person typed. Used by MessageComponent and by
 * sessionMessageReconciliation.
 */
export function readUserMessage(
  content: string,
  attached: ChatImage[] | undefined,
): { text: string; images: ChatImage[]; handoff?: { from: string; text: string } } {
  const handoffMatch = HANDOFF_PREFIX.exec(content);
  const typed = handoffMatch ? content.slice(handoffMatch[0].length) : content;
  const handoff = handoffMatch ? { handoff: { from: handoffMatch[1], text: handoffMatch[2] } } : {};
  const stored = splitStoredImages(typed);
  return attached?.length
    ? { text: stored.text.replace(IMAGE_PLACEHOLDER, '').trim(), images: attached, ...handoff }
    : { ...stored, ...handoff };
}
