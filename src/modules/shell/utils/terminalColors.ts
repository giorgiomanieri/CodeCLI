import type { ITheme, ITerminalOptions } from '@xterm/xterm';

import { PALETTES } from '@/shared/appearance';
import type { PaletteId } from '@/shared/appearance';

// The options that follow the app's light/dark theme. They are applied when the
// terminal is created and re-applied to the open terminal on every toggle, so the
// pty behind it keeps running. xterm answers OSC 10/11 colour queries from
// `theme`, which is what TUIs that probe the terminal at startup (Codex, Claude
// Code's "auto" theme) read to choose a light or dark look.
export type TerminalColorOptions = Pick<ITerminalOptions, 'theme' | 'minimumContrastRatio'>;

const AVORIO_DARK: TerminalColorOptions = {
  // xterm's default: leave the colours programs ask for untouched.
  minimumContrastRatio: 1,
  // Keep the runtime theme keys used by the previous JSX implementation.
  theme: {
    background: '#1e1e1e',
    foreground: '#d4d4d4',
    cursor: '#ffffff',
    cursorAccent: '#1e1e1e',
    selectionBackground: '#264f78',
    selectionForeground: '#ffffff',
    black: '#000000',
    red: '#cd3131',
    green: '#0dbc79',
    yellow: '#e5e510',
    blue: '#2472c8',
    magenta: '#bc3fbc',
    cyan: '#11a8cd',
    white: '#e5e5e5',
    brightBlack: '#666666',
    brightRed: '#f14c4c',
    brightGreen: '#23d18b',
    brightYellow: '#f5f543',
    brightBlue: '#3b8eea',
    brightMagenta: '#d670d6',
    brightCyan: '#29b8db',
    brightWhite: '#ffffff',
    extendedAnsi: [
      '#000000',
      '#800000',
      '#008000',
      '#808000',
      '#000080',
      '#800080',
      '#008080',
      '#c0c0c0',
      '#808080',
      '#ff0000',
      '#00ff00',
      '#ffff00',
      '#0000ff',
      '#ff00ff',
      '#00ffff',
      '#ffffff',
    ],
  },
};

const AVORIO_LIGHT: TerminalColorOptions = {
  // Many CLIs hard-code truecolor accents picked for a dark background (bright
  // yellow, white, cyan). WCAG AA contrast (VS Code's terminal default) makes
  // xterm darken just those cells on white instead of leaving them unreadable.
  minimumContrastRatio: 4.5,
  // Based on GitHub's Primer light palette. The bright variants are darker than
  // Primer's, because xterm draws bold text in them: every colour except the two
  // whites keeps at least 4.5:1 against the white background.
  theme: {
    background: '#ffffff',
    foreground: '#1f2328',
    cursor: '#1f2328',
    cursorAccent: '#ffffff',
    selectionBackground: '#add6ff',
    selectionForeground: '#1f2328',
    black: '#24292f',
    red: '#cf222e',
    green: '#116329',
    yellow: '#9a6700',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1b7c83',
    white: '#6e7781',
    brightBlack: '#57606a',
    brightRed: '#a40e26',
    brightGreen: '#1a7f37',
    brightYellow: '#7d4e00',
    brightBlue: '#0550ae',
    brightMagenta: '#6639ba',
    brightCyan: '#0e6d73',
    brightWhite: '#8c959f',
  },
};

/** `h s% l%` (the form the CSS tokens use) to `#rrggbb`. */
function hslToHex(hsl: string): string {
  const [hue, saturation, lightness] = hsl.split(/\s+/).map((part) => parseFloat(part));
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * The terminal colours for a palette and light/dark mode. `avorio` keeps the
 * colours the terminal always had; the other palettes keep the same ANSI colours
 * (chosen for contrast on a light or dark ground) and take the surface and text
 * colours from the palette, so the terminal matches the rest of the app.
 */
export function getTerminalColors(palette: PaletteId, isDark: boolean): TerminalColorOptions {
  const base = isDark ? AVORIO_DARK : AVORIO_LIGHT;
  if (palette === 'avorio') {
    return base;
  }

  const tokens = PALETTES[palette][isDark ? 'dark' : 'light'];
  const background = hslToHex(tokens.background);
  const foreground = hslToHex(tokens.foreground);
  return {
    minimumContrastRatio: base.minimumContrastRatio,
    theme: {
      ...base.theme,
      background,
      foreground,
      cursor: foreground,
      cursorAccent: background,
    },
  };
}

export const getTerminalTheme = (palette: PaletteId, isDark: boolean): ITheme =>
  getTerminalColors(palette, isDark).theme ?? {};
