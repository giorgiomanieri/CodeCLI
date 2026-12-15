import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import MissingCliNotice from '@/modules/chat/composer/MissingCliNotice';
import { api } from '@/shared/api';

const answer = (installed: boolean) => new Response(JSON.stringify({ success: true, data: { installed } }));

beforeEach(() => {
  vi.restoreAllMocks();
});

test('a missing agent is announced until a new check finds it', async () => {
  const status = vi.spyOn(api.providers, 'authStatus').mockResolvedValueOnce(answer(false)).mockResolvedValueOnce(answer(true));
  render(<MissingCliNotice provider="claude" />);
  const alert = await screen.findByRole('alert');
  fireEvent.click(alert.querySelector('button') as HTMLButtonElement);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(status).toHaveBeenCalledTimes(2);
});

test('an installed agent, or an unknown state, shows nothing', async () => {
  const status = vi.spyOn(api.providers, 'authStatus').mockResolvedValueOnce(answer(true)).mockRejectedValueOnce(new Error('offline'));
  const view = render(<MissingCliNotice provider="claude" />);
  view.rerender(<MissingCliNotice provider="codex" />);
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('alert')).toBeNull();
});
