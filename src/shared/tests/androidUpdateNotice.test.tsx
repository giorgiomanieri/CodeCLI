import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import AndroidUpdateNotice from '@/shared/components/AndroidUpdateNotice';

const showWith = (userAgent: string, minimum?: number) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  render(<AndroidUpdateNotice minimum={minimum} />);
  return screen.queryByRole('link')?.getAttribute('href') ?? null;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('an app older than this version needs is offered the new one', () => {
  expect(showWith('Chrome/134 Mobile CodeCLI-Android/2', 3)).toContain('/releases/latest/download/CodeCLI-Android.apk');
});

test('it can be put away', () => {
  showWith('Chrome/134 Mobile CodeCLI-Android/2', 3);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.queryByRole('link') === null).toBe(true);
});

test('a recent enough app is left alone', () => {
  expect(showWith('Chrome/134 Mobile CodeCLI-Android/3', 3)).toBeNull();
  cleanup();
  expect(showWith('Chrome/134 Mobile CodeCLI-Android/1')).toBeNull();
});

test('a browser never sees it', () => {
  expect(showWith('Chrome/134 Mobile', 3)).toBeNull();
});
