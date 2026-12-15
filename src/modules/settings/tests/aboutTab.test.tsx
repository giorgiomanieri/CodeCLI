import { afterEach, expect, it, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';

import { i18n } from '@/modules/i18n';
import AboutTab from '@/modules/settings/tabs/AboutTab';

afterEach(() => {
  vi.unstubAllGlobals();
  void i18n.changeLanguage('en');
});

it('shows the local version and how to update, and asks no release server', async () => {
  const fetchSpy = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchSpy);
  await i18n.changeLanguage('it');

  render(<AboutTab />);

  expect(screen.getByText('v0.0.0-test')).toBeTruthy();
  expect(screen.getByText('Aggiornamenti: git pull, poi npm ci && npm run build nella cartella del progetto')).toBeTruthy();
  expect(screen.getByText(/Basato su CloudCLI/)).toBeTruthy();
  expect(fetchSpy).not.toHaveBeenCalled();
});
