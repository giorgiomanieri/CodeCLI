import { clsx, type ClassValue } from 'clsx';
import i18next, { type i18n as I18n } from 'i18next';
import { twMerge } from 'tailwind-merge';

import { PLUGIN_TRANSLATION_KEYS } from '@/shared/constants';
import type { ChatAttachment, Plugin, Project, ProjectSession, QuickSettingsTab, SlashCommand } from '@/shared/types';

//----------------- DEPLOYMENT MODE ------------

/**
 * Indicates whether the app runs in Platform mode (hosted) or OSS mode (self-hosted).
 * Read it to hide or gate features that only exist in one of the two deployments.
 */
export const IS_PLATFORM = import.meta.env?.VITE_IS_PLATFORM === 'true';

// ---------------------------

//----------------- TAILWIND CLASS COMPOSITION ------------

/**
 * Merges conditional class names and resolves conflicting Tailwind utilities so the
 * last-specified utility wins. Use it for every className built from props or state.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// ---------------------------

//----------------- CLIPBOARD ------------

/**
 * Copies text with `document.execCommand`, the only path that works in browsers or
 * contexts where the async Clipboard API is unavailable. Private to `copyTextToClipboard`.
 */
function fallbackCopyToClipboard(text: string): boolean {
  if (!text || typeof document === 'undefined') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }

  return copied;
}

/**
 * Copies text to the clipboard, falling back to a hidden textarea when the Clipboard API
 * is blocked. Resolves to whether the copy succeeded so callers can show copied feedback.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) {
    return false;
  }

  let copied = false;

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }

  if (!copied) {
    copied = fallbackCopyToClipboard(text);
  }

  return copied;
}

/**
 * Saves a blob through the browser's download flow under `fileName`. The name
 * goes to the anchor's `download` attribute as-is, so non-ASCII names survive.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');

  anchor.href = url;
  anchor.download = fileName;

  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  // Revoking in the same task can cancel the download in Firefox and Safari,
  // which read the object URL after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// ---------------------------

//----------------- NOTIFICATION SOUND ------------

/** localStorage key holding the user's completion-sound preference. Private to the sound helpers. */
const NOTIFICATION_SOUND_ENABLED_STORAGE_KEY = 'notificationSoundEnabled';

/** The browser's AudioContext constructor, including the webkit-prefixed fallback; undefined outside a browser. */
const AudioContextConstructor =
  typeof window !== 'undefined'
    ? window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    : undefined;

/** Lazily created and reused, because browsers cap how many AudioContexts a page may open. */
let audioContext: AudioContext | null = null;

/** Reports whether the user has left completion sounds on; defaults to on when unset. */
export const isNotificationSoundEnabled = (): boolean => {
  if (typeof localStorage === 'undefined') {
    return true;
  }

  return localStorage.getItem(NOTIFICATION_SOUND_ENABLED_STORAGE_KEY) !== 'false';
};

/** Persists the user's completion-sound preference; call it from settings toggles. */
export const setNotificationSoundEnabled = (enabled: boolean): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }

  localStorage.setItem(NOTIFICATION_SOUND_ENABLED_STORAGE_KEY, String(enabled));
};

/** Returns the shared AudioContext, creating it on first use. Private to the sound helpers. */
const getAudioContext = (): AudioContext | null => {
  if (!AudioContextConstructor) {
    return null;
  }

  if (!audioContext) {
    audioContext = new AudioContextConstructor();
  }

  return audioContext;
};

/** Schedules one synthesized sine tone on the shared context. Private to `playNotificationSound`. */
const playTone = (
  context: AudioContext,
  frequency: number,
  startsAt: number,
  duration: number,
  peakVolume: number,
): void => {
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, startsAt);

  // Shape the volume so the synthesized tone starts and stops cleanly.
  gain.gain.setValueAtTime(0.0001, startsAt);
  gain.gain.exponentialRampToValueAtTime(peakVolume, startsAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startsAt);
  oscillator.stop(startsAt + duration + 0.02);
};

/**
 * Plays the two-tone notification chime, honouring the user's preference unless `force`
 * is set (settings previews pass `force` so the user can hear the sound while it is off).
 */
export const playNotificationSound = async ({ force = false } = {}): Promise<void> => {
  if (!force && !isNotificationSoundEnabled()) {
    return;
  }

  const context = getAudioContext();
  if (!context) {
    return;
  }

  try {
    if (context.state === 'suspended') {
      await context.resume();
    }

    const now = context.currentTime;
    playTone(context, 740, now, 0.12, 0.075);
    playTone(context, 988, now + 0.11, 0.16, 0.06);
  } catch (error) {
    // Browsers may block audio until the page receives a user gesture.
    console.warn('Unable to play notification sound:', error);
  }
};

/** Plays the chime for a finished assistant turn; named for the chat call site it serves. */
export const playChatCompletionSound = (options = {}): Promise<void> => playNotificationSound(options);

// ---------------------------

//----------------- DOCUMENT TITLE ------------

/** Browser tab title shown when no project or session is selected. Private to the title helpers. */
const DEFAULT_PAGE_TITLE = 'CodeCLI';

/**
 * Reads a session's own name: the persisted `summary` (the custom name the sessions API
 * returns for every provider, Cursor included), else the `name` a Cursor session object
 * may carry locally, else ''. Used by `getSessionTitle` and by the spoken session name,
 * which says nothing in place of a placeholder.
 */
export const getSessionOwnName = (session: ProjectSession): string =>
  (session.summary as string) || (session.name as string) || '';

/**
 * Resolves the human-readable label for a session: its own name (`getSessionOwnName`),
 * else the provider's placeholder. Reads the same fields in the same order as the
 * sidebar row, so the header, document title and sidebar never disagree about a
 * session's name.
 */
export const getSessionTitle = (session: ProjectSession): string => {
  const title = getSessionOwnName(session);
  if (session.__provider === 'cursor') {
    return title || i18next.t('mainContent.untitledSession');
  }

  return title || i18next.t('mainContent.newSession');
};

/**
 * Builds the browser tab title for the current selection: the session title when one is
 * open, otherwise the project name, otherwise the app name.
 */
export const getPageTitle = (
  selectedProject: Project | null,
  selectedSession: ProjectSession | null,
): string => {
  if (selectedSession) {
    return getSessionTitle(selectedSession);
  }

  const displayName = selectedProject?.displayName?.trim();
  return displayName ? `${displayName} - ${DEFAULT_PAGE_TITLE}` : DEFAULT_PAGE_TITLE;
};

// ---------------------------

//----------------- SLASH COMMANDS ------------

/**
 * Whether a slash command is a provider skill (as opposed to a built-in or a
 * custom `.md` command). Skills are mapped with `type: 'skill'`; the metadata
 * check catches entries that only carry the skill marker there. Used wherever
 * commands are grouped or executed differently by kind.
 */
export const isSkillCommand = (command: SlashCommand): boolean =>
  command.type === 'skill' || command.metadata?.type === 'skill';

// ---------------------------

//----------------- QUICK SETTINGS PANEL ------------

/** DOM id of a quick settings tab button; pairs with `getQuickSettingsTabPanelId` for aria-controls / aria-labelledby. */
export const getQuickSettingsTabId = (tab: QuickSettingsTab): string => `quick-settings-tab-${tab}`;

/** DOM id of the tabpanel a quick settings tab controls; pairs with `getQuickSettingsTabId`. */
export const getQuickSettingsTabPanelId = (tab: QuickSettingsTab): string => `quick-settings-tabpanel-${tab}`;

// ---------------------------

//----------------- PLUGIN LOCALIZATION ------------

/** Resolves the settings card text and workspace tab label from the same plugin translation. */
export function getLocalizedPluginText(
  plugin: Pick<Plugin, 'name' | 'displayName' | 'description' | 'shellName'>,
  i18n: Pick<I18n, 'resolvedLanguage' | 'language' | 'getFixedT'>,
) {
  const { displayName, description } = plugin;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  if (locale === 'en' || !Object.prototype.hasOwnProperty.call(PLUGIN_TRANSLATION_KEYS, plugin.name)) {
    return { name: plugin.shellName ?? displayName, description };
  }

  const translationKey = PLUGIN_TRANSLATION_KEYS[plugin.name as keyof typeof PLUGIN_TRANSLATION_KEYS];
  const t = i18n.getFixedT(locale, 'settings', `pluginSettings.${translationKey}`);
  return {
    name: plugin.shellName ?? t('name', { defaultValue: displayName, fallbackLng: false }),
    description: t('description', { defaultValue: description, fallbackLng: false }),
  };
}

// ---------------------------

//----------------- CHAT ATTACHMENTS ------------

/**
 * Tells whether a chat attachment is an image, by its mime type or, failing that, its file extension.
 * Used by the composer to split a message's attachments into images and files, and by the terminal input builder to write an image as a plain path and a file as an `@path` reference.
 */
export function isImageAttachment(attachment: ChatAttachment): boolean {
  if (attachment.mimeType?.startsWith('image/')) return true;
  return /\.(gif|jpe?g|png|svg|webp)$/i.test(attachment.path || attachment.name || '');
}

/**
 * A token count in few characters: "340", "1,2K", "18K", "1,1M", "2B". Used wherever the app
 * shows tokens (composer, replies, usage dialog, workflows, Code Mode comparison).
 */
export function formatTokenCount(count: number, language = 'it'): string {
  const value = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  if (value < 1000) return String(value);
  // Each step starts where the one below would round up to 1000.
  const [size, unit] = value < 999_500 ? [1e3, 'K'] : value < 999_500_000 ? [1e6, 'M'] : [1e9, 'B'];
  const scaled = value / Number(size);
  return `${scaled.toLocaleString(language, { maximumFractionDigits: scaled < 9.95 ? 1 : 0 })}${unit}`;
}

// ---------------------------

//----------------- SERVER TEXT ------------

type ServerTextParams = Record<string, unknown>;

type ServerTextPattern = { key: string; pattern: RegExp; names: string[] };

const SERVER_TEXT_PLACEHOLDER = /\{\{(\w+)\}\}/g;
let serverTextPatterns: ServerTextPattern[] | null = null;

/** The English server texts as patterns, the most specific first: "Pinned to X, the current Y release." also reads as "Pinned to X.". */
function getServerTextPatterns(): ServerTextPattern[] {
  if (serverTextPatterns) return serverTextPatterns;
  const bundle = i18next.getResourceBundle('en', 'serverText') as Record<string, string> | undefined;
  if (!bundle) return [];
  const literalLength = (text: string) => text.replace(SERVER_TEXT_PLACEHOLDER, '').length;
  serverTextPatterns = Object.entries(bundle)
    .sort(([, left], [, right]) => literalLength(right) - literalLength(left))
    .map(([key, text]) => {
      // split() on a pattern with one group gives literal, name, literal, name, …
      const parts = text.split(SERVER_TEXT_PLACEHOLDER);
      const source = parts.map((part, index) => (index % 2 ? '([\\s\\S]+?)' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      return { key, pattern: new RegExp(`^${source.join('')}$`), names: parts.filter((_part, index) => index % 2) };
    });
  return serverTextPatterns;
}

/** One text of a server namespace in the current language, or null in English, without a translation, or when a value it names is missing. */
function readServerTranslation(namespace: 'apiErrors' | 'serverText', key: string, params: ServerTextParams): string | null {
  const language = i18next.resolvedLanguage ?? i18next.language;
  if (!language || language === 'en') return null;
  const template: unknown = i18next.getResource(language, namespace, key);
  if (typeof template !== 'string') return null;
  let isComplete = true;
  const text = template.replace(SERVER_TEXT_PLACEHOLDER, (_match, name: string) => {
    const value = params[name];
    if (typeof value === 'string') return translateServerText(value);
    if (typeof value === 'number') return String(value);
    isComplete = false;
    return '';
  });
  return isComplete ? text : null;
}

/**
 * Translates a text the server wrote in English and sent without a code (a model's
 * description, an account label, a note in the chat) through the `serverText` namespace.
 * A text it does not know, such as a program's own output, comes back as it is.
 */
export function translateServerText(text: string): string {
  const language = i18next.resolvedLanguage ?? i18next.language;
  if (!text || !language || language === 'en') return text;
  for (const { key, pattern, names } of getServerTextPatterns()) {
    const match = pattern.exec(text);
    if (match) {
      return readServerTranslation('serverText', key, Object.fromEntries(names.map((name, index) => [name, match[index + 1]]))) ?? text;
    }
  }
  return text;
}

/** The translation of a server error `{ code, params }` from the `apiErrors` namespace, or null when the server's own message is to be shown. */
export function translateServerError(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const { code, params } = error as { code?: unknown; params?: unknown };
  if (typeof code !== 'string') return null;
  return readServerTranslation('apiErrors', code, params && typeof params === 'object' ? params as ServerTextParams : {});
}
