/** A numbered item as typed at the start of a line: indent, number, "." or ")", the space after it, and the item's text. */
const NUMBERED_ITEM = /^(\s*)(\d{1,9})([.)])(\s+)(.*)$/;

/**
 * What a new line typed at the cursor becomes inside a numbered list, or null
 * where nothing changes. After an item it starts the next number with the same
 * indent and spacing; on an item still empty it ends the list, removing the
 * marker. Used by useChatComposerState for the composer's new lines.
 */
export function continueNumberedList(value: string, selectionStart: number, selectionEnd: number): { value: string; cursor: number } | null {
  if (selectionStart !== selectionEnd) return null;
  const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
  const item = NUMBERED_ITEM.exec(value.slice(lineStart, selectionStart));
  if (!item) return null;
  const [, indent, number, separator, space, text] = item;
  const lineEnd = value.indexOf('\n', selectionStart);
  const restOfLine = value.slice(selectionStart, lineEnd === -1 ? value.length : lineEnd);

  if (!text.trim() && !restOfLine.trim()) {
    return { value: value.slice(0, lineStart) + value.slice(selectionStart), cursor: lineStart };
  }
  const marker = `\n${indent}${Number(number) + 1}${separator}${space}`;
  return { value: value.slice(0, selectionStart) + marker + value.slice(selectionEnd), cursor: selectionStart + marker.length };
}
