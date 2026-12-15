import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import { useTheme } from '@/shared/context/ThemeContext';
import {
  CHAT_WIDTHS,
  DEFAULT_APPEARANCE,
  backgroundKey,
  buildCssVariables,
  clampDeviceFontScale,
  normalizeAppearance,
  normalizeChatWidth,
} from '@/shared/appearance';
import type { AppearancePreferences, ChatBackgroundSetting, ChatWidth, FontKind, FontSetting } from '@/shared/appearance';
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
  chatWidth: ChatWidth;
  setChatWidth: (width: ChatWidth) => void;
};

/** Per-device overrides, kept out of the server preferences on purpose: a phone and a PC want different sizes. */
const DEVICE_STORAGE_KEY = 'appearance-device';

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

const readStoredPrefs = (): AppearancePreferences =>
  normalizeAppearance(readUserPreference<unknown>('appearance', null));

type DeviceAppearance = { fontScale?: unknown; chatWidth?: unknown };

const readDeviceAppearance = (): DeviceAppearance => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DEVICE_STORAGE_KEY) ?? 'null');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const storeDeviceAppearance = (patch: DeviceAppearance): void => {
  try {
    localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify({ ...readDeviceAppearance(), ...patch }));
  } catch {
    // The change still applies for this session; only its persistence is lost.
  }
};

export const useAppearance = (): AppearanceContextValue => {
  const context = useContext(AppearanceContext);
  if (!context) {
    throw new Error('useAppearance must be used within an AppearanceProvider');
  }
  return context;
};

/** The picture behind a chat: the session's own, else its project's, else the one for all chats. Outside the provider, the default without one. */
export const useChatBackground = (sessionId: string | null, projectId: string | null): ChatBackgroundSetting => {
  const { chatBackground, ownBackgrounds } = useContext(AppearanceContext)?.prefs ?? DEFAULT_APPEARANCE;
  return (sessionId ? ownBackgrounds[backgroundKey('session', sessionId)] : undefined)
    ?? (projectId ? ownBackgrounds[backgroundKey('project', projectId)] : undefined)
    ?? chatBackground;
};

/**
 * Mounted inside ThemeProvider. Translates the appearance preferences and the
 * resolved light/dark mode into CSS variables on the document root, so a change
 * is visible immediately and no reload is needed.
 */
export const AppearanceProvider = ({ children }: { children: ReactNode }) => {
  const { isDarkMode } = useTheme();
  const [prefs, setPrefsState] = useState<AppearancePreferences>(readStoredPrefs);
  const [deviceFontScale, setDeviceFontScaleState] = useState(() => clampDeviceFontScale(readDeviceAppearance().fontScale));
  const [chatWidth, setChatWidthState] = useState(() => normalizeChatWidth(readDeviceAppearance().chatWidth));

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

  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--chat-width', CHAT_WIDTHS[chatWidth]);
  }, [chatWidth]);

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
    storeDeviceAppearance({ fontScale: next });
    setDeviceFontScaleState(next);
  }, []);

  const setChatWidth = useCallback((width: ChatWidth) => {
    storeDeviceAppearance({ chatWidth: width });
    setChatWidthState(width);
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({ prefs, setPrefs, deviceFontScale, setDeviceFontScale, chatWidth, setChatWidth }),
    [prefs, setPrefs, deviceFontScale, setDeviceFontScale, chatWidth, setChatWidth],
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
};
