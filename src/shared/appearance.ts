/**
 * Appearance preferences: palette, accent colour and fonts, and the pure
 * translation of them into the CSS custom properties the stylesheet reads.
 *
 * Kept free of React and of the preference store so it can be tested on its own
 * and reused (xterm reads the same fonts and colours in the terminal panel).
 */

export type PaletteId = 'avorio' | 'grafite' | 'salvia' | 'notte';

export type FontSetting = { family: string; size: number };

/** The picture behind the chat. Both percentages go from 0 to 100. */
export type ChatBackgroundSetting = {
  /** Name of the picture in the server's assets folder, or null for none. */
  image: string | null;
  /** How much of the picture fades into the palette's background. */
  imageTransparency: number;
  /** How much the text column hides of the picture behind it. */
  columnOpacity: number;
};

export const backgroundKey = (scope: 'session' | 'project', id: string): string => `${scope}:${id}`;

export type AppearancePreferences = {
  palette: PaletteId;
  /** Accent colour as `#rrggbb`, or null to keep the palette's own. */
  accent: string | null;
  fonts: { ui: FontSetting; chat: FontSetting; terminal: FontSetting };
  chatBackground: ChatBackgroundSetting;
  /** The backgrounds of single sessions and projects, by `backgroundKey`; the other chats follow `chatBackground`. */
  ownBackgrounds: Record<string, ChatBackgroundSetting>;
};

export type FontKind = keyof AppearancePreferences['fonts'];

/** The colour tokens of `index.css` that a palette sets. Values are `h s% l%`. */
export type CssToken =
  | 'background' | 'foreground'
  | 'card' | 'card-foreground'
  | 'popover' | 'popover-foreground'
  | 'primary' | 'primary-foreground'
  | 'secondary' | 'secondary-foreground'
  | 'muted' | 'muted-foreground'
  | 'accent' | 'accent-foreground'
  | 'destructive' | 'destructive-foreground'
  | 'warning'
  | 'border' | 'input' | 'ring';

export const PALETTE_IDS: PaletteId[] = ['avorio', 'grafite', 'salvia', 'notte'];

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  palette: 'avorio',
  accent: null,
  fonts: {
    ui: { family: 'Inter', size: 14 },
    chat: { family: 'Source Serif 4', size: 16 },
    terminal: { family: 'JetBrains Mono', size: 13 },
  },
  chatBackground: { image: null, imageTransparency: 30, columnOpacity: 85 },
  ownBackgrounds: {},
};

export const FONT_CHOICES: Record<FontKind, string[]> = {
  ui: ['Inter', 'IBM Plex Sans', 'Sistema'],
  chat: ['Source Serif 4', 'Inter', 'IBM Plex Sans', 'Sistema'],
  terminal: ['JetBrains Mono', 'IBM Plex Mono', 'Cascadia Code', 'Consolas'],
};

const SYSTEM_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SYSTEM_SERIF = 'Georgia, Cambria, "Times New Roman", serif';
const SYSTEM_MONO = 'Consolas, "Cascadia Mono", "SFMono-Regular", Menlo, monospace';

/** CSS font-family value for each choice; every family ends in a system fallback. */
const FONT_STACKS: Record<string, string> = {
  Inter: `"Inter Variable", "Inter", ${SYSTEM_SANS}`,
  'IBM Plex Sans': `"IBM Plex Sans", ${SYSTEM_SANS}`,
  Sistema: SYSTEM_SANS,
  'Source Serif 4': `"Source Serif 4 Variable", "Source Serif 4", ${SYSTEM_SERIF}`,
  'JetBrains Mono': `"JetBrains Mono Variable", "JetBrains Mono", ${SYSTEM_MONO}`,
  'IBM Plex Mono': `"IBM Plex Mono", ${SYSTEM_MONO}`,
  'Cascadia Code': `"Cascadia Code", ${SYSTEM_MONO}`,
  Consolas: SYSTEM_MONO,
};

const FALLBACK_STACK: Record<FontKind, string> = {
  ui: SYSTEM_SANS,
  chat: SYSTEM_SERIF,
  terminal: SYSTEM_MONO,
};

export const fontStack = (kind: FontKind, family: string): string =>
  FONT_CHOICES[kind].includes(family) ? FONT_STACKS[family] : FALLBACK_STACK[kind];

const FONT_SIZE_RANGE: Record<FontKind, [number, number]> = {
  ui: [10, 24],
  chat: [10, 28],
  terminal: [8, 28],
};

export const DEVICE_FONT_SCALE_RANGE = { min: 0.85, max: 1.3 } as const;

export const clampDeviceFontScale = (value: unknown): number => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.min(DEVICE_FONT_SCALE_RANGE.max, Math.max(DEVICE_FONT_SCALE_RANGE.min, number));
};

type SchemeInput = {
  background: string;
  foreground: string;
  card: string;
  muted: string;
  mutedForeground: string;
  border: string;
  input: string;
  primary: string;
  primaryForeground: string;
  destructive: string;
  destructiveForeground: string;
  warning: string;
};

/** Fills the tokens that always mirror another one (popover = card, accent = muted, ring = primary). */
const scheme = (s: SchemeInput): Record<CssToken, string> => ({
  background: s.background,
  foreground: s.foreground,
  card: s.card,
  'card-foreground': s.foreground,
  popover: s.card,
  'popover-foreground': s.foreground,
  primary: s.primary,
  'primary-foreground': s.primaryForeground,
  secondary: s.muted,
  'secondary-foreground': s.foreground,
  muted: s.muted,
  'muted-foreground': s.mutedForeground,
  accent: s.muted,
  'accent-foreground': s.foreground,
  destructive: s.destructive,
  'destructive-foreground': s.destructiveForeground,
  warning: s.warning,
  border: s.border,
  input: s.input,
  ring: s.primary,
});

// The warning (amber) shares the destructive pair's place in every palette: it must read on the palette's background.
const LIGHT_DESTRUCTIVE = { destructive: '0 84.2% 60.2%', destructiveForeground: '210 40% 98%', warning: '32 95% 40%' };
const DARK_DESTRUCTIVE = { destructive: '0 62.8% 30.6%', destructiveForeground: '40 8% 93%', warning: '38 92% 55%' };

/** The widths the chat column can have on this device; `adaptive` takes all the room the window gives it. */
export const CHAT_WIDTHS = { narrow: '40rem', normal: '47.5rem', wide: '70rem', adaptive: '100%' } as const;

export type ChatWidth = keyof typeof CHAT_WIDTHS;

export const normalizeChatWidth = (value: unknown): ChatWidth =>
  (typeof value === 'string' && Object.keys(CHAT_WIDTHS).includes(value) ? value as ChatWidth : 'normal');

export const PALETTES: Record<PaletteId, { light: Record<CssToken, string>; dark: Record<CssToken, string> }> = {
  // The original cream and blue.
  avorio: {
    light: scheme({
      background: '44 22% 96%', foreground: '36 25% 4%', card: '0 0% 100%',
      muted: '44 15% 91%', mutedForeground: '40 5% 44%', border: '44 14% 87%', input: '44 14% 87%',
      primary: '221.2 83.2% 53.3%', primaryForeground: '210 40% 98%', ...LIGHT_DESTRUCTIVE,
    }),
    dark: scheme({
      background: '0 0% 8%', foreground: '40 8% 93%', card: '0 0% 12%',
      muted: '0 0% 17%', mutedForeground: '0 0% 60%', border: '0 0% 17%', input: '0 0% 23%',
      primary: '217.2 91.2% 59.8%', primaryForeground: '0 0% 8%', ...DARK_DESTRUCTIVE,
    }),
  },
  // Cool neutral greys.
  grafite: {
    light: scheme({
      background: '220 14% 96%', foreground: '220 20% 8%', card: '0 0% 100%',
      muted: '220 12% 91%', mutedForeground: '220 8% 42%', border: '220 12% 86%', input: '220 12% 86%',
      primary: '220 70% 45%', primaryForeground: '210 40% 98%', ...LIGHT_DESTRUCTIVE,
    }),
    dark: scheme({
      background: '220 10% 10%', foreground: '220 10% 92%', card: '220 10% 14%',
      muted: '220 9% 19%', mutedForeground: '220 7% 62%', border: '220 9% 20%', input: '220 9% 26%',
      primary: '217 80% 64%', primaryForeground: '220 10% 8%', ...DARK_DESTRUCTIVE,
    }),
  },
  // Soft greens.
  salvia: {
    light: scheme({
      background: '95 16% 95%', foreground: '150 25% 8%', card: '0 0% 100%',
      muted: '100 13% 90%', mutedForeground: '120 7% 40%', border: '100 12% 85%', input: '100 12% 85%',
      primary: '152 45% 30%', primaryForeground: '0 0% 100%', ...LIGHT_DESTRUCTIVE,
    }),
    dark: scheme({
      background: '150 12% 9%', foreground: '100 10% 92%', card: '150 11% 13%',
      muted: '150 9% 18%', mutedForeground: '130 6% 61%', border: '150 9% 19%', input: '150 9% 25%',
      primary: '147 40% 55%', primaryForeground: '150 15% 7%', ...DARK_DESTRUCTIVE,
    }),
  },
  // Deep blue night.
  notte: {
    light: scheme({
      background: '222 30% 95%', foreground: '224 40% 8%', card: '0 0% 100%',
      muted: '222 24% 90%', mutedForeground: '222 10% 42%', border: '222 22% 85%', input: '222 22% 85%',
      primary: '245 60% 50%', primaryForeground: '0 0% 100%', ...LIGHT_DESTRUCTIVE,
    }),
    dark: scheme({
      background: '224 35% 8%', foreground: '218 25% 92%', card: '224 30% 12%',
      muted: '224 25% 17%', mutedForeground: '222 14% 63%', border: '224 25% 19%', input: '224 25% 25%',
      primary: '239 84% 72%', primaryForeground: '224 35% 6%', ...DARK_DESTRUCTIVE,
    }),
  },
};

const HEX = /^#[0-9a-f]{6}$/i;

const hexToRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/** `#rrggbb` to the `h s% l%` form the tokens use. */
export function hexToHsl(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  let saturation = 0;

  if (delta !== 0) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue = (hue * 60 + 360) % 360;
  }

  const round = (value: number) => Math.round(value * 10) / 10;
  return `${round(hue)} ${round(saturation * 100)}% ${round(lightness * 100)}%`;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const MIN_CONTRAST = 4.5;
const DARK_FOREGROUND = { hex: '#141414', hsl: '0 0% 8%' };
const LIGHT_FOREGROUND = { hex: '#ffffff', hsl: '0 0% 100%' };

/**
 * The text colour that reads best on `accent`: near-black or white, whichever
 * contrasts more. On mid tones neither reaches 4.5, so pure black is the last
 * resort (black or white always clears 4.5 on any colour).
 */
export function accentForeground(accent: string): string {
  const onDark = contrastRatio(accent, DARK_FOREGROUND.hex);
  const onLight = contrastRatio(accent, LIGHT_FOREGROUND.hex);
  if (Math.max(onDark, onLight) >= MIN_CONTRAST) {
    return onDark >= onLight ? DARK_FOREGROUND.hsl : LIGHT_FOREGROUND.hsl;
  }
  return contrastRatio(accent, '#000000') >= onLight ? '0 0% 0%' : LIGHT_FOREGROUND.hsl;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const normalizeFont = (kind: FontKind, raw: unknown): FontSetting => {
  const fallback = DEFAULT_APPEARANCE.fonts[kind];
  if (!isRecord(raw)) return { ...fallback };
  const family = typeof raw.family === 'string' && FONT_CHOICES[kind].includes(raw.family) ? raw.family : fallback.family;
  const [min, max] = FONT_SIZE_RANGE[kind];
  const size = typeof raw.size === 'number' && Number.isFinite(raw.size) ? Math.min(max, Math.max(min, raw.size)) : fallback.size;
  return { family, size };
};

/** Turns whatever the store holds (nothing, a partial value, a newer client's value) into valid preferences. */
const normalizePercent = (value: unknown, fallback: number): number =>
  (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : fallback);

/** The oldest choices go first: the preferences are sent whole at every change. */
const MAX_OWN_BACKGROUNDS = 300;

function normalizeChatBackground(raw: unknown): ChatBackgroundSetting {
  const source = isRecord(raw) ? raw : {};
  const defaults = DEFAULT_APPEARANCE.chatBackground;
  return {
    image: typeof source.image === 'string' && source.image ? source.image : null,
    imageTransparency: normalizePercent(source.imageTransparency, defaults.imageTransparency),
    columnOpacity: normalizePercent(source.columnOpacity, defaults.columnOpacity),
  };
}

export function normalizeAppearance(raw: unknown): AppearancePreferences {
  const source = isRecord(raw) ? raw : {};
  const fonts = isRecord(source.fonts) ? source.fonts : {};
  return {
    palette: PALETTE_IDS.includes(source.palette as PaletteId) ? (source.palette as PaletteId) : DEFAULT_APPEARANCE.palette,
    accent: typeof source.accent === 'string' && HEX.test(source.accent) ? source.accent.toLowerCase() : null,
    fonts: {
      ui: normalizeFont('ui', fonts.ui),
      chat: normalizeFont('chat', fonts.chat),
      terminal: normalizeFont('terminal', fonts.terminal),
    },
    chatBackground: normalizeChatBackground(source.chatBackground),
    ownBackgrounds: Object.fromEntries(
      Object.entries(isRecord(source.ownBackgrounds) ? source.ownBackgrounds : {})
        .slice(-MAX_OWN_BACKGROUNDS)
        .map(([key, background]) => [key, normalizeChatBackground(background)]),
    ),
  };
}

/**
 * Every CSS custom property the appearance sets on the document root.
 *
 * `deviceFontScale` multiplies the UI and chat sizes only; the terminal size is
 * left alone because xterm reads it from the preferences directly.
 */
export function buildCssVariables(
  prefs: AppearancePreferences,
  isDark: boolean,
  deviceFontScale: number,
): Record<string, string> {
  const tokens = { ...PALETTES[prefs.palette][isDark ? 'dark' : 'light'] };

  if (prefs.accent) {
    const accent = hexToHsl(prefs.accent);
    tokens.primary = accent;
    tokens.ring = accent;
    tokens['primary-foreground'] = accentForeground(prefs.accent);
  }

  const variables: Record<string, string> = {};
  for (const [token, value] of Object.entries(tokens)) {
    variables[`--${token}`] = value;
  }

  // The navigation tokens are the same colours with an alpha, so they follow
  // the palette and the accent instead of staying on the original blue.
  variables['--nav-glass-bg'] = `${tokens.card} / ${isDark ? 0.55 : 0.7}`;
  variables['--nav-tab-glow'] = `${tokens.primary} / ${isDark ? 0.25 : 0.18}`;
  variables['--nav-tab-ring'] = `${tokens.primary} / ${isDark ? 0.15 : 0.1}`;
  variables['--nav-float-ring'] = `${tokens.border} / ${isDark ? 0.3 : 0.5}`;
  variables['--nav-divider-color'] = `${tokens.border} / 0.5`;
  variables['--nav-input-bg'] = `${tokens.muted} / 0.5`;
  variables['--nav-input-focus-ring'] = `${tokens.primary} / ${isDark ? 0.25 : 0.22}`;

  const scale = clampDeviceFontScale(deviceFontScale);
  const size = (value: number) => `${Math.round(value * scale * 100) / 100}px`;

  variables['--font-ui'] = fontStack('ui', prefs.fonts.ui.family);
  variables['--font-chat'] = fontStack('chat', prefs.fonts.chat.family);
  variables['--font-mono'] = fontStack('terminal', prefs.fonts.terminal.family);
  variables['--font-size-ui'] = size(prefs.fonts.ui.size);
  variables['--font-size-chat'] = size(prefs.fonts.chat.size);

  return variables;
}
