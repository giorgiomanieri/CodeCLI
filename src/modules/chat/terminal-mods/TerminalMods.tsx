import { useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, WheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDownIcon, PanelRightIcon } from 'lucide-react';
import type { ITheme } from '@xterm/xterm';

import { useAppearance } from '@/shared/context/AppearanceContext';
import { useTheme } from '@/shared/context/ThemeContext';
import { fontStack } from '@/shared/appearance';
import { getTerminalTheme } from '@/modules/shell';
import { useTerminalMods } from '@/modules/chat/hooks/useTerminalMods';
import type { ShellInputBridge, TuiMouseAction, TuiRegion, TuiRun } from '@/shared/types';

type TerminalModsProps = { bridge: ShellInputBridge | null };

const ANSI_KEYS = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
] as const satisfies ReadonlyArray<keyof ITheme>;

const LINE_HEIGHT_EM = 1.25;
/** How far the wheel turns, in pixels, for one step in the terminal. */
const WHEEL_STEP = 40;

function colorOf(color: string | undefined, theme: ITheme): string | undefined {
  return color?.startsWith('ansi') ? theme[ANSI_KEYS[Number(color.slice(4))]] : color;
}

/** The arms of each frame character: up, right, down, left. */
const FRAME_ARMS: Record<string, string> = {
  '─': 'rl', '━': 'rl', '│': 'ud', '┃': 'ud', '╭': 'rd', '┌': 'rd', '╮': 'dl', '┐': 'dl', '╰': 'ur', '└': 'ur', '╯': 'ul', '┘': 'ul',
  '├': 'urd', '┤': 'udl', '┬': 'rdl', '┴': 'url', '┼': 'urdl',
};
const ARM_STYLES: Record<string, CSSProperties> = {
  u: { left: '50%', top: 0, height: '50%', width: 1 },
  d: { left: '50%', top: '50%', height: '50%', width: 1 },
  l: { left: 0, top: '50%', width: '50%', height: 1 },
  r: { left: '50%', top: '50%', width: '50%', height: 1 },
};
const FRAME_PARTS = /([─━]+|[│┃╭┌╮┐╰└╯┘├┤┬┴┼])/;

/** Text whose frames are drawn as lines: the font may lack those characters, and another font's do not fit the columns. */
function FramedText({ text }: { text: string }) {
  return text.split(FRAME_PARTS).map((part, index) => (index % 2 === 0 ? part : (
    <span key={index} className="relative inline-block align-top" style={{ width: `${part.length}ch`, height: `${LINE_HEIGHT_EM}em` }}>
      {[...FRAME_ARMS[part[0]]].map((arm) => <span key={arm} aria-hidden className="absolute bg-current" style={ARM_STYLES[arm]} />)}
    </span>
  )));
}

/** The colour of text that names none: readable on the region's own ground, whatever theme Claude was started in. */
function defaultTextColor(background: string | undefined, theme: ITheme): string | undefined {
  const channels = background?.match(/^#(..)(..)(..)$/)?.slice(1).map((channel) => parseInt(channel, 16));
  if (!channels) return theme.foreground;
  return channels[0] * 0.3 + channels[1] * 0.59 + channels[2] * 0.11 < 128 ? '#d4d4d4' : '#1f1f1f';
}

function runStyle(run: TuiRun, theme: ITheme): CSSProperties {
  const fg = colorOf(run.fg, theme);
  const bg = colorOf(run.bg, theme);
  return {
    color: run.inverse ? bg ?? theme.background : fg,
    backgroundColor: run.inverse ? fg ?? theme.foreground : bg,
    fontWeight: run.bold ? 600 : undefined,
    fontStyle: run.italic ? 'italic' : undefined,
    textDecoration: run.underline ? 'underline' : undefined,
    opacity: run.dim ? 0.6 : undefined,
  };
}

/** A part of the terminal's screen drawn as text with its colours; a press or the wheel goes to the same cell there. */
function TerminalRegion({ region, label, minFontPx, onMouse }: {
  region: TuiRegion;
  label: string;
  minFontPx: number;
  onMouse: (col: number, row: number, action: TuiMouseAction) => void;
}) {
  const { isDarkMode } = useTheme();
  const { prefs } = useAppearance();
  const theme = getTerminalTheme(prefs.palette, isDarkMode);
  const background = colorOf(region.rows[0]?.[0]?.bg, theme) ?? theme.background;
  const wheelRef = useRef(0);

  const sendAt = (event: MouseEvent<HTMLElement>, action: TuiMouseAction) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const col = Math.floor(((event.clientX - box.left) / box.width) * region.cols);
    const row = Math.floor(((event.clientY - box.top) / box.height) * region.rows.length);
    onMouse(region.col + Math.min(Math.max(col, 0), region.cols - 1), region.row + Math.min(Math.max(row, 0), region.rows.length - 1), action);
  };
  const handleWheel = (event: WheelEvent<HTMLElement>) => {
    wheelRef.current += event.deltaY;
    if (Math.abs(wheelRef.current) < WHEEL_STEP) return;
    sendAt(event, wheelRef.current < 0 ? 'up' : 'down');
    wheelRef.current = 0;
  };

  return (
    <div
      className="overflow-x-auto p-1.5"
      style={{ containerType: 'inline-size', backgroundColor: background, color: defaultTextColor(background, theme) }}
    >
      <div
        role="group"
        aria-label={label}
        data-terminal-region=""
        className="cursor-pointer select-none whitespace-pre"
        // A character of these fonts is 0.6em wide: the region's columns fill the width there is.
        style={{
          width: `${region.cols}ch`,
          fontFamily: fontStack('terminal', prefs.fonts.terminal.family),
          fontSize: `clamp(${minFontPx}px, calc(100cqw / ${region.cols * 0.605}), 13px)`,
          lineHeight: LINE_HEIGHT_EM,
        }}
        onClick={(event) => sendAt(event, 'click')}
        onWheel={handleWheel}
      >
        {region.rows.map((runs, row) => (
          <div key={row} style={{ height: `${LINE_HEIGHT_EM}em` }}>
            {runs.map((run, index) => <span key={index} style={runStyle(run, theme)}><FramedText text={run.text} /></span>)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The pane of a mod beside the conversation, on a wide screen. Used by ChatInterface. */
export function TerminalModsPane({ bridge }: TerminalModsProps) {
  const { t } = useTranslation('chat');
  const pane = useTerminalMods(bridge)?.pane;
  if (!pane || pane.rows.length === 0) return null;
  return (
    <aside className="hidden w-[min(30rem,40%)] shrink-0 overflow-y-auto border-l border-border/60 lg:block">
      <TerminalRegion
        region={pane}
        label={t('terminalMods.pane')}
        minFontPx={8}
        onMouse={(col, row, action) => bridge?.sendTuiMouse?.(col, row, action)}
      />
    </aside>
  );
}

/** Above the composer: the bands of the mods and, on a small screen, their pane behind a button. Used by ChatInterface. */
export function TerminalModsBands({ bridge }: TerminalModsProps) {
  const { t } = useTranslation('chat');
  const mods = useTerminalMods(bridge);
  // Whether the pane is open on a small screen, where it would cover the conversation.
  const [isPaneOpen, setIsPaneOpen] = useState(false);
  const pane = mods?.pane?.rows.length ? mods.pane : null;
  const bands = mods?.bands?.rows.length ? mods.bands : null;
  if (!pane && !bands) return null;
  const onMouse = (col: number, row: number, action: TuiMouseAction) => bridge?.sendTuiMouse?.(col, row, action);

  return (
    <div className="chat-content-width mx-auto mb-2 space-y-1 px-2 sm:px-4">
      {pane && (
        <div className="overflow-hidden rounded-lg border border-border/60 lg:hidden">
          <button
            type="button"
            aria-expanded={isPaneOpen}
            onClick={() => setIsPaneOpen((open) => !open)}
            className="flex min-h-9 w-full items-center gap-2 bg-card px-3 text-xs text-muted-foreground hover:text-foreground"
          >
            <PanelRightIcon className="h-3.5 w-3.5" aria-hidden />
            <span className="flex-1 text-left">{t('terminalMods.pane')}</span>
            <ChevronDownIcon className={`h-3.5 w-3.5 transition-transform ${isPaneOpen ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {isPaneOpen && (
            <div className="max-h-[45vh] overflow-y-auto">
              <TerminalRegion region={pane} label={t('terminalMods.pane')} minFontPx={8} onMouse={onMouse} />
            </div>
          )}
        </div>
      )}
      {bands && (
        <div className="overflow-hidden rounded-lg border border-border/60">
          <TerminalRegion region={bands} label={t('terminalMods.bands')} minFontPx={10} onMouse={onMouse} />
        </div>
      )}
    </div>
  );
}
