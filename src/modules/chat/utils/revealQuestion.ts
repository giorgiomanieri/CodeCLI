const INLINE = 'a, b, code, del, em, i, mark, s, span, strong, sub, sup, u';
const FLASH_CLASS = 'search-highlight-flash';
const FLASH_MS = 4000;
const ATTEMPTS = 10;

/** The last block of a message that asks something: a question mark in code or in an address does not. */
function findQuestionBlock(row: HTMLElement): Element | null {
  const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let found: Element | null = null;
  while (texts.nextNode()) {
    const { parentElement, textContent } = texts.currentNode;
    if (parentElement && !parentElement.closest('code, pre') && /[?？]/.test((textContent ?? '').replace(/https?:\/\/\S+/g, ''))) found = parentElement;
  }
  // The paragraph, not the bold words in it.
  while (found && found !== row && found.matches(INLINE)) found = found.parentElement;
  return found;
}

/**
 * Brings the question that closes a message into view and flashes it. Used by
 * ChatInterface for the alert of a question waiting in the chat.
 */
export function revealQuestion(container: HTMLElement, timestamp: string | number | Date): void {
  // The last one: the message it answers can carry the same time.
  const row = [...container.querySelectorAll<HTMLElement>('[data-message-timestamp]')]
    .filter((element) => element.dataset.messageTimestamp === String(timestamp)).at(-1);
  if (!row) return;
  const attempt = (remaining: number) => {
    const question = findQuestionBlock(row);
    if (question) {
      question.scrollIntoView({ behavior: 'smooth', block: 'center' });
      question.classList.add(FLASH_CLASS);
      setTimeout(() => question.classList.remove(FLASH_CLASS), FLASH_MS);
      return;
    }
    // A row far from the screen has no text until it comes near.
    if (remaining === ATTEMPTS) row.scrollIntoView({ block: 'end' });
    if (remaining > 0) requestAnimationFrame(() => attempt(remaining - 1));
  };
  attempt(ATTEMPTS);
}
