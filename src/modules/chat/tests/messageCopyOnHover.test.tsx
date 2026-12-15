import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import '@/modules/i18n';
import MessageCopyControl from '@/modules/chat/transcript/MessageCopyControl';

test('the copy control shows on hover, and stays while it says the text was copied', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
  const { container } = render(<MessageCopyControl content="hello" messageType="user" />);
  const root = container.firstElementChild as HTMLElement;
  expect(root.classList.contains('opacity-0')).toBe(true);
  expect(root.classList.contains('group-hover/message:opacity-100')).toBe(true);

  fireEvent.click(screen.getAllByRole('button')[0]);
  await vi.waitFor(() => expect(root.classList.contains('opacity-0')).toBe(false));
});
