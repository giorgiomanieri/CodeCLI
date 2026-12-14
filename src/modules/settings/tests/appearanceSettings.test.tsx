import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import { PALETTES } from '@/shared/appearance';
import { AppearanceProvider } from '@/shared/context/AppearanceContext';
import { ThemeProvider } from '@/shared/context/ThemeContext';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import { readUserPreference, resetUserPreferences } from '@/shared/userSettings';
import AppearanceSettingsTab from '@/modules/settings/tabs/AppearanceSettingsTab';

vi.mock('@/shared/api', () => ({
  api: {
    user: {
      preferences: async () => new Response('{}', { status: 200 }),
      savePreferences: async () => new Response('{}', { status: 200 }),
    },
  },
}));

const rootVar = (name: string) => document.documentElement.style.getPropertyValue(name);
const stored = () => readUserPreference<{
  palette: string;
  accent: string | null;
  fonts: Record<string, { family: string; size: number }>;
}>('appearance', null as never);

const renderTab = () => render(
  <ThemeProvider>
    <UiPreferencesProvider>
      <AppearanceProvider>
        <AppearanceSettingsTab projectSortOrder="name" onProjectSortOrderChange={() => undefined} />
      </AppearanceProvider>
    </UiPreferencesProvider>
  </ThemeProvider>,
);

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
  document.documentElement.removeAttribute('style');
  document.documentElement.classList.remove('dark');
});

describe('AppearanceSettingsTab', () => {
  it('selectingPaletteUpdatesPrefs: choosing a palette saves it and applies it at once', () => {
    renderTab();
    expect(screen.getByRole('button', { name: 'Ivory' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Sage' }));

    expect(stored().palette).toBe('salvia');
    expect(rootVar('--background')).toBe(PALETTES.salvia.light.background);
    expect(screen.getByRole('button', { name: 'Sage' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ivory' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('customAccentAndReset: a suggested or free colour sets the accent and Default clears it', () => {
    renderTab();

    fireEvent.click(screen.getByRole('button', { name: 'Violet' }));
    expect(stored().accent).toBe('#7c3aed');

    fireEvent.change(screen.getByLabelText('Custom colour'), { target: { value: '#112233' } });
    expect(stored().accent).toBe('#112233');
    expect(rootVar('--primary')).not.toBe(PALETTES.avorio.light.primary);

    fireEvent.click(screen.getByRole('button', { name: 'Default' }));
    expect(stored().accent).toBeNull();
    expect(rootVar('--primary')).toBe(PALETTES.avorio.light.primary);
  });

  it('fontFamilyAndSizePerSurface: each surface changes on its own and the preview follows', () => {
    renderTab();

    fireEvent.change(screen.getByLabelText('Terminal font'), { target: { value: 'Consolas' } });
    fireEvent.change(screen.getByLabelText('Terminal size'), { target: { value: '18' } });
    fireEvent.change(screen.getByLabelText('Chat size'), { target: { value: '20' } });

    expect(stored().fonts.terminal).toEqual({ family: 'Consolas', size: 18 });
    expect(stored().fonts.chat).toEqual({ family: 'Source Serif 4', size: 20 });
    expect(stored().fonts.ui).toEqual({ family: 'Inter', size: 14 });
    expect(rootVar('--font-size-chat')).toBe('20px');

    const preview = screen.getByTestId('font-preview-chat');
    expect(preview.style.fontSize).toBe('20px');
    expect(preview.style.fontFamily).toContain('Source Serif 4');
  });

  it('deviceScaleSlider: the text size stays on this device and is not saved with the preferences', () => {
    renderTab();

    fireEvent.change(screen.getByLabelText('Text size'), { target: { value: '120' } });

    expect(JSON.parse(localStorage.getItem('appearance-device') ?? '{}')).toEqual({ fontScale: 1.2 });
    expect(rootVar('--font-size-ui')).toBe('16.8px');
    expect(stored()?.palette ?? 'avorio').toBe('avorio');
    expect(JSON.stringify(localStorage.getItem('user-preferences') ?? '')).not.toContain('fontScale');
  });
});
