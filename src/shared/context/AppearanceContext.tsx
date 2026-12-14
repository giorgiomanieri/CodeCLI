import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import { useTheme } from '@/shared/context/ThemeContext';
import {
  buildCssVariables,
  clampDeviceFontScale,
  normalizeAppearance,
} from '@/shared/appearance';
import type { AppearancePreferences, FontKind, FontSetting } from '@/shared/appearance';
import {
  readUserPreference,
  subscribeToUserPreferences,
  writeUserPreference,
} from '@/shared/userSettings';

/** A partial update: each surface font may be patched on its own (family or size) without touching the others. */
export type AppearancePatch = Partial<Omit<AppearancePreferences, 'fonts'>> & {
  fonts?: Partial<Record<FontKind, Partial<FontSetting>>>;
};

type AppearanceContextValue = {
  prefs: AppearancePreferences;
  setPrefs: (patch: AppearancePatch) => void;
  deviceFontScale: number;
  setDeviceFontScale: (scale: number) => void;
};

/** Per-device override, kept out of the server preferences on purpose: a phone and a PC want different sizes. */
const DEVICE_STORAGE_KEY = 'appearance-device';

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

const readStoredPrefs = (): AppearancePreferences =>
  normalizeAppearance(readUserPreference<unknown>('appearance', null));

const readDeviceFontScale = (): number => {
  try {
    const raw = localStorage.getItem(DEVICE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return clampDeviceFontScale(
      parsed && typeof parsed === 'object' ? (parsed as { fontScale?: unknown }).fontScale : undefined,
    );
  } catch {
    return 1;
  }
};

export const useAppearance = (): AppearanceContextValue => {
  const context = useContext(AppearanceContext);
  if (!context) {
    throw new Error('useAppearance must be used within an AppearanceProvider');
  }
  return context;
};

/**
 * Mounted inside ThemeProvider. Translates the appearance preferences and the
 * resolved light/dark mode into CSS variables on the document root, so a change
 * is visible immediately and no reload is needed.
 */
export const AppearanceProvider = ({ children }: { children: ReactNode }) => {
  const { isDarkMode } = useTheme();
  const [prefs, setPrefsState] = useState<AppearancePreferences>(readStoredPrefs);
  const [deviceFontScale, setDeviceFontScaleState] = useState(readDeviceFontScale);

  // A change made on another device arrives through the preference store.
  useEffect(() => subscribeToUserPreferences(() => {
    setPrefsState(readStoredPrefs());
  }), []);

  useLayoutEffect(() => {
    const style = document.documentElement.style;
    for (const [name, value] of Object.entries(buildCssVariables(prefs, isDarkMode, deviceFontScale))) {
      style.setProperty(name, value);
    }
  }, [prefs, isDarkMode, deviceFontScale]);

  const setPrefs = useCallback((patch: AppearancePatch) => {
    const current = readStoredPrefs();
    const fonts = { ...current.fonts };
    for (const kind of Object.keys(patch.fonts ?? {}) as FontKind[]) {
      fonts[kind] = { ...fonts[kind], ...patch.fonts?.[kind] };
    }
    const next = normalizeAppearance({ ...current, ...patch, fonts });
    writeUserPreference('appearance', next);
    setPrefsState(next);
  }, []);

  const setDeviceFontScale = useCallback((scale: number) => {
    const next = clampDeviceFontScale(scale);
    try {
      localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify({ fontScale: next }));
    } catch {
      // The scale still applies for this session; only its persistence is lost.
    }
    setDeviceFontScaleState(next);
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({ prefs, setPrefs, deviceFontScale, setDeviceFontScale }),
    [prefs, setPrefs, deviceFontScale, setDeviceFontScale],
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
};
