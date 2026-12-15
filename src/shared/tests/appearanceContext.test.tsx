import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { beforeEach, test, vi } from 'vitest';

import { PALETTES } from '@/shared/appearance';
import { AppearanceProvider, useAppearance } from '@/shared/context/AppearanceContext';
import { ThemeProvider } from '@/shared/context/ThemeContext';
import type * as userSettings from '@/shared/userSettings';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

vi.mock('@/shared/api', () => ({
  api: {
    user: {
      preferences: async () => new Response('{}', { status: 200 }),
      savePreferences: async () => new Response('{}', { status: 200 }),
    },
  },
}));

const writeSpy = vi.hoisted(() => vi.fn());

vi.mock('@/shared/userSettings', async (importOriginal) => {
  const actual = await importOriginal<typeof userSettings>();
  return {
    ...actual,
    writeUserPreference: (...args: Parameters<typeof actual.writeUserPreference>) => {
      writeSpy(...args);
      return actual.writeUserPreference(...args);
    },
  };
});

const wrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(ThemeProvider, null, React.createElement(AppearanceProvider, null, children));

const rootVar = (name: string) => document.documentElement.style.getPropertyValue(name);

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
  writeSpy.mockClear();
  document.documentElement.removeAttribute('style');
  document.documentElement.classList.remove('dark');
});

test('appliesVariablesWithoutReload: changing prefs updates the root style', () => {
  const { result } = renderHook(() => useAppearance(), { wrapper });
  assert.equal(rootVar('--background'), PALETTES.avorio.light.background);

  act(() => {
    result.current.setPrefs({ palette: 'salvia', accent: '#e11d48' });
  });

  assert.equal(rootVar('--background'), PALETTES.salvia.light.background);
  assert.notEqual(rootVar('--primary'), PALETTES.salvia.light.primary);
  assert.equal(rootVar('--ring'), rootVar('--primary'));
});

test('paletteFollowsThemeMode: the dark variant is used when the theme is dark', () => {
  writeUserPreference('theme', 'dark');
  writeUserPreference('appearance', { palette: 'notte' });
  writeSpy.mockClear();

  renderHook(() => useAppearance(), { wrapper });

  assert.equal(rootVar('--background'), PALETTES.notte.dark.background);
});

test('patching one surface font keeps the other fonts and the rest of that font', () => {
  const { result } = renderHook(() => useAppearance(), { wrapper });

  act(() => {
    result.current.setPrefs({ fonts: { ui: { family: 'IBM Plex Sans' } } });
  });
  act(() => {
    result.current.setPrefs({ fonts: { terminal: { size: 18 } } });
  });

  assert.deepEqual(result.current.prefs.fonts, {
    ui: { family: 'IBM Plex Sans', size: 14 },
    chat: { family: 'Source Serif 4', size: 16 },
    terminal: { family: 'JetBrains Mono', size: 18 },
  });
});

test('deviceScaleMultipliesSizesOnlyLocally: the scale is never sent to the preference store', () => {
  const { result } = renderHook(() => useAppearance(), { wrapper });

  act(() => {
    result.current.setDeviceFontScale(1.2);
  });

  assert.equal(rootVar('--font-size-ui'), '16.8px');
  assert.equal(rootVar('--font-size-chat'), '19.2px');
  assert.deepEqual(JSON.parse(localStorage.getItem('appearance-device') ?? '{}'), { fontScale: 1.2 });
  assert.equal(writeSpy.mock.calls.length, 0);

  act(() => {
    result.current.setPrefs({ palette: 'grafite' });
  });
  assert.equal(JSON.stringify(writeSpy.mock.calls).includes('fontScale'), false);
});

test('the device scale is read from this device on start and clamped', () => {
  localStorage.setItem('appearance-device', JSON.stringify({ fontScale: 5 }));

  const { result } = renderHook(() => useAppearance(), { wrapper });

  assert.equal(result.current.deviceFontScale, 1.3);
});

test('the chat width stays on this device, next to the text size', () => {
  const { result } = renderHook(() => useAppearance(), { wrapper });
  assert.equal(rootVar('--chat-width'), '47.5rem');

  act(() => result.current.setDeviceFontScale(1.2));
  act(() => result.current.setChatWidth('wide'));
  assert.equal(rootVar('--chat-width'), '70rem');
  assert.deepEqual(JSON.parse(localStorage.getItem('appearance-device') ?? '{}'), { fontScale: 1.2, chatWidth: 'wide' });

  act(() => result.current.setChatWidth('adaptive'));
  assert.equal(result.current.chatWidth, 'adaptive');
  assert.equal(rootVar('--chat-width'), '100%');
});
