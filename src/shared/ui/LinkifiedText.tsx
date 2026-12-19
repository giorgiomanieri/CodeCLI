import { Fragment } from 'react';

/** A web address in running text, up to the first space or closing bracket. */
const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;
/** Punctuation that ends a sentence rather than the address. */
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/** Whether a whole string is one web address, as inline code often is. */
export const isWebUrl = (text: string): boolean => /^https?:\/\/[^\s<>"'`]+$/.test(text.trim());

/** The class of a link in the chat, the same as Markdown's. */
export const CHAT_LINK_CLASS = 'text-blue-600 hover:underline dark:text-blue-400';

/**
 * Plain text with its web addresses as links that open in a new window: the
 * desktop app and the Android app hand that window to the system browser.
 * Used by chat for the messages it does not render as Markdown.
 */
export function LinkifiedText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <a key={start} href={url} target="_blank" rel="noopener noreferrer" className={CHAT_LINK_CLASS}>
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last === 0) return <>{text}</>;
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((part, index) => <Fragment key={index}>{part}</Fragment>)}</>;
}
