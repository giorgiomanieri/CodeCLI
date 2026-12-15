import type { ChatAttachment } from '@/shared/types';
import { isImageAttachment } from '@/shared/utils';

const BRACKETED_PASTE_START = '\x1b[200~';
const BRACKETED_PASTE_END = '\x1b[201~';

// Control characters other than tab (\t) and newline (\n). Removing ESC keeps
// pasted text from ending the bracketed paste early or typing keys into the CLI.
const UNSAFE_CONTROL_CHARACTERS = /[\x00-\x08\x0b-\x1f\x7f]/g;

/** Whether a path is already absolute (POSIX root or Windows drive). */
const isAbsolutePath = (value: string): boolean => value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);

/** Writes one attachment the way the Claude CLI reads it: images as a plain path, other files as `@path`. */
function formatAttachmentReference(attachment: ChatAttachment, projectPath: string): string | null {
  if (!attachment.path) {
    return null;
  }

  const absolutePath = isAbsolutePath(attachment.path)
    ? attachment.path
    : `${projectPath.replace(/\/+$/, '')}/${attachment.path}`;
  const escapedPath = absolutePath.replace(/ /g, '\\ ');
  return isImageAttachment(attachment) ? escapedPath : `@${escapedPath}`;
}

/**
 * Builds the bytes the composer writes to the terminal's input in split view, so the
 * Claude CLI receives the message as if it had been typed there: single-line text as
 * typed, multi-line text and any attachment as a bracketed paste (the CLI turns a pasted
 * image path into an image). Enter is not included: the composer sends it as a write of
 * its own, since a key in the same chunk as the text can be read as part of the paste.
 * Used by the chat composer.
 */
export function buildTerminalInput({
  text,
  attachments,
  projectPath,
}: {
  text: string;
  attachments: ChatAttachment[];
  projectPath: string;
}): string {
  const cleanText = text
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_CONTROL_CHARACTERS, '')
    .replace(/\n+$/, '');
  const references = attachments
    .map((attachment) => formatAttachmentReference(attachment, projectPath))
    .filter((reference): reference is string => reference !== null);
  const body = [cleanText, ...references].filter((part) => part !== '').join(' ');

  return body.includes('\n') || references.length > 0
    ? `${BRACKETED_PASTE_START}${body}${BRACKETED_PASTE_END}`
    : body;
}

/** The message inside a payload of `buildTerminalInput`, as the transcript will hold it. Used by the composer for its echo. */
export function readTerminalInputText(payload: string): string {
  return payload.replace(BRACKETED_PASTE_START, '').replace(BRACKETED_PASTE_END, '');
}
