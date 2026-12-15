import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { ClipboardAddon, type IClipboardProvider } from '@xterm/addon-clipboard';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import type { ITerminalOptions } from '@xterm/xterm';

import { fontStack } from '@/shared/appearance';
import { useAppearance } from '@/shared/context/AppearanceContext';
import { useTheme } from '@/shared/context/ThemeContext';
import type { MobileTerminalSelectionManager, Project } from '@/shared/types';
import { copyTextToClipboard } from '@/shared/utils';
import { TERMINAL_INIT_DELAY_MS } from '@/shared/constants';
import { installMobileTerminalSelection } from '@/modules/shell/utils/mobileTerminalSelection';
import { isAtSharedSize } from '@/modules/shell/utils/sharedTerminalSize';
import { sendSocketMessage, type ShellClientRole } from '@/modules/shell/utils/socket';
import { getTerminalColors } from '@/modules/shell/utils/terminalColors';
import { ensureXtermFocusStyles } from '@/modules/shell/utils/terminalStyles';

const TERMINAL_RESIZE_DELAY_MS = 50;

// Font and colours come from the appearance preferences, not from here.
const TERMINAL_OPTIONS: ITerminalOptions = {
  cursorBlink: true,
  allowProposedApi: true,
  allowTransparency: false,
  convertEol: true,
  scrollback: 10000,
  tabStopWidth: 4,
  windowsMode: false,
  macOptionIsMeta: true,
  macOptionClickForcesSelection: true,
};


// CLIs running inside the pty (e.g. `claude auth login`'s "press c to copy"
// device-flow prompt) write to the clipboard via an OSC 52 escape sequence,
// not a browser event — xterm.js ignores OSC 52 unless a clipboard addon is
// loaded. Routes writes through the same fallback-aware helper the terminal's
// own selection-copy shortcut uses, since `navigator.clipboard` is often
// unavailable on self-hosted, non-HTTPS deployments.
// `ClipboardSelectionType.SYSTEM` is `'c'` (vs. `'p'` for the X11 primary
// selection) — compared as a literal since the addon ships it as a const
// enum, which isolatedModules builds (esbuild/Vite) can't import as a value.
const oscClipboardProvider: IClipboardProvider = {
  readText: async (selection) => {
    if (selection !== 'c') {
      return '';
    }
    try {
      return (await navigator.clipboard?.readText?.()) || '';
    } catch {
      return '';
    }
  },
  writeText: async (selection, text) => {
    if (selection !== 'c') {
      return;
    }
    await copyTextToClipboard(text);
  },
};

// The addon's published typings declare a single `(provider?)` constructor
// param, but the shipped runtime actually takes `(base64?, provider?)` — see
// node_modules/@xterm/addon-clipboard/lib/addon-clipboard.js. Cast to call it
// the way it's really implemented.
const ClipboardAddonCtor = ClipboardAddon as unknown as new (
  base64?: unknown,
  provider?: IClipboardProvider,
) => ClipboardAddon;

type UseShellTerminalOptions = {
  terminalContainerRef: RefObject<HTMLDivElement>;
  terminalRef: MutableRefObject<Terminal | null>;
  fitAddonRef: MutableRefObject<FitAddon | null>;
  wsRef: MutableRefObject<WebSocket | null>;
  selectedProject: Project | null | undefined;
  minimal: boolean;
  isRestarting: boolean;
  closeSocket: () => void;
  role?: ShellClientRole;
  /** False while the shell is hidden (split view): nothing is fitted or reported to the pty. */
  isVisible?: boolean;
  /** Read at each key: in a plain terminal Esc is needed (vim), beside an agent it is not sent. */
  isPlainShellRef?: MutableRefObject<boolean>;
};

type UseShellTerminalResult = {
  isInitialized: boolean;
  clearTerminalScreen: () => void;
  disposeTerminal: () => void;
};

export function useShellTerminal({
  terminalContainerRef,
  terminalRef,
  fitAddonRef,
  wsRef,
  selectedProject,
  minimal,
  isRestarting,
  closeSocket,
  role = 'panel',
  isVisible = true,
  isPlainShellRef,
}: UseShellTerminalOptions): UseShellTerminalResult {
  const { isDarkMode } = useTheme();
  const { prefs, deviceFontScale } = useAppearance();
  const { palette } = prefs;
  const fontFamily = fontStack('terminal', prefs.fonts.terminal.family);
  const fontSize = Math.round(prefs.fonts.terminal.size * deviceFontScale * 100) / 100;
  const [isInitialized, setIsInitialized] = useState(false);
  // Read through a ref when the terminal is created: with the theme in that
  // effect's dependencies, a toggle would dispose the terminal and close the
  // socket instead of repainting the session that is running.
  const isDarkModeRef = useRef(isDarkMode);
  // Same reason for the palette and font: read at creation, applied by effects afterwards.
  const paletteRef = useRef(palette);
  const fontRef = useRef({ fontFamily, fontSize });
  const resizeTimeoutRef = useRef<number | null>(null);
  const mobileSelectionRef = useRef<MobileTerminalSelectionManager | null>(null);
  const selectedProjectKey = selectedProject?.fullPath || selectedProject?.path || '';
  const hasSelectedProject = Boolean(selectedProject);

  useEffect(() => {
    ensureXtermFocusStyles();
  }, []);

  const isVisibleRef = useRef(isVisible);
  // Declared before the effect below so the ref is current when it fits.
  useEffect(() => {
    isVisibleRef.current = isVisible;
  }, [isVisible]);

  // The one place the terminal is fitted and its size sent to the pty. A hidden
  // or zero-sized container would fit to 0 columns and shrink the pty with it,
  // so it does nothing then.
  const fitAndReport = useCallback(() => {
    const container = terminalContainerRef.current;
    const currentFitAddon = fitAddonRef.current;
    const currentTerminal = terminalRef.current;
    if (!isVisibleRef.current || !container || !currentFitAddon || !currentTerminal) {
      return;
    }
    if (container.clientWidth === 0 || container.clientHeight === 0) {
      return;
    }

    // Drawn at a larger screen's size: only report this one, the server answers with the size to draw.
    const isShared = isAtSharedSize(container);
    if (!isShared) {
      currentFitAddon.fit();
    }
    const own = (isShared ? currentFitAddon.proposeDimensions() : null) ?? currentTerminal;
    sendSocketMessage(wsRef.current, { type: 'resize', cols: own.cols, rows: own.rows, role });
  }, [fitAddonRef, role, terminalContainerRef, terminalRef, wsRef]);

  // Showing the terminal again fits it once. It goes through the same debounce
  // as the resize observer, which fires when the container regains a size, so
  // the two collapse into a single fit.
  const wasVisibleRef = useRef(isVisible);
  useEffect(() => {
    if (isVisible && !wasVisibleRef.current) {
      if (resizeTimeoutRef.current !== null) {
        window.clearTimeout(resizeTimeoutRef.current);
      }
      resizeTimeoutRef.current = window.setTimeout(() => {
        resizeTimeoutRef.current = null;
        fitAndReport();
      }, TERMINAL_RESIZE_DELAY_MS);
    }
    wasVisibleRef.current = isVisible;
  }, [fitAndReport, isVisible]);

  const clearTerminalScreen = useCallback(() => {
    if (!terminalRef.current) {
      return;
    }

    terminalRef.current.clear();
    terminalRef.current.write('\x1b[2J\x1b[H');
  }, [terminalRef]);

  const disposeTerminal = useCallback(() => {
    if (mobileSelectionRef.current) {
      mobileSelectionRef.current.dispose();
      mobileSelectionRef.current = null;
    }

    if (terminalRef.current) {
      terminalRef.current.dispose();
      terminalRef.current = null;
    }

    fitAddonRef.current = null;
    setIsInitialized(false);
  }, [fitAddonRef, terminalRef]);

  useEffect(() => {
    const terminalContainer = terminalContainerRef.current;
    if (!terminalContainer || !hasSelectedProject || isRestarting || terminalRef.current) {
      return;
    }

    const nextTerminal = new Terminal({
      ...TERMINAL_OPTIONS,
      ...fontRef.current,
      ...getTerminalColors(paletteRef.current, isDarkModeRef.current),
    });
    terminalRef.current = nextTerminal;

    const nextFitAddon = new FitAddon();
    fitAddonRef.current = nextFitAddon;
    nextTerminal.loadAddon(nextFitAddon);

    nextTerminal.loadAddon(new ClipboardAddonCtor(undefined, oscClipboardProvider));

    // Avoid wrapped partial links in compact login flows.
    if (!minimal) {
      nextTerminal.loadAddon(new WebLinksAddon());
    }

    try {
      nextTerminal.loadAddon(new WebglAddon());
    } catch {
      console.warn('[Shell] WebGL renderer unavailable, using Canvas fallback');
    }

    nextTerminal.open(terminalContainer);
    mobileSelectionRef.current = installMobileTerminalSelection(
      nextTerminal,
      terminalContainer,
      {
        onFontSizeChange: (fontSize) => {
          nextTerminal.options.fontSize = fontSize;

          if (fitAddonRef.current) {
            fitAndReport();
          } else {
            nextTerminal.refresh(0, nextTerminal.rows - 1);
          }
        },
      },
    );

    const copyTerminalSelection = async () => {
      const selection = nextTerminal.getSelection();
      if (!selection) {
        return false;
      }

      return copyTextToClipboard(selection);
    };

    const handleTerminalCopy = (event: ClipboardEvent) => {
      if (!nextTerminal.hasSelection()) {
        return;
      }

      const selection = nextTerminal.getSelection();
      if (!selection) {
        return;
      }

      event.preventDefault();

      if (event.clipboardData) {
        event.clipboardData.setData('text/plain', selection);
        return;
      }

      void copyTextToClipboard(selection);
    };

    terminalContainer.addEventListener('copy', handleTerminalCopy);

    nextTerminal.attachCustomKeyEventHandler((event) => {
      // Esc pressed by mistake would stop the agent: its button does that.
      if (event.key === 'Escape' && !isPlainShellRef?.current) {
        return false;
      }

      if (
        event.type === 'keydown' &&
        (event.ctrlKey || event.metaKey) &&
        event.key?.toLowerCase() === 'c' &&
        nextTerminal.hasSelection()
      ) {
        event.preventDefault();
        event.stopPropagation();
        void copyTerminalSelection();
        return false;
      }

      if (
        event.type === 'keydown' &&
        (event.ctrlKey || event.metaKey) &&
        event.key?.toLowerCase() === 'v'
      ) {
        // Block native paste so data is only injected after clipboard-read resolves.
        event.preventDefault();
        event.stopPropagation();

        if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
          navigator.clipboard
            .readText()
            .then((text) => {
              sendSocketMessage(wsRef.current, {
                type: 'input',
                data: text,
              });
            })
            .catch(() => {});
        }

        return false;
      }

      return true;
    });

    window.setTimeout(fitAndReport, TERMINAL_INIT_DELAY_MS);

    setIsInitialized(true);

    const dataSubscription = nextTerminal.onData((data) => {
      sendSocketMessage(wsRef.current, {
        type: 'input',
        data,
      });
    });

    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimeoutRef.current !== null) {
        window.clearTimeout(resizeTimeoutRef.current);
      }

      resizeTimeoutRef.current = window.setTimeout(() => {
        resizeTimeoutRef.current = null;
        fitAndReport();
      }, TERMINAL_RESIZE_DELAY_MS);
    });

    resizeObserver.observe(terminalContainer);


    return () => {
      terminalContainer.removeEventListener('copy', handleTerminalCopy);
      resizeObserver.disconnect();
      if (resizeTimeoutRef.current !== null) {
        window.clearTimeout(resizeTimeoutRef.current);
        resizeTimeoutRef.current = null;
      }
      dataSubscription.dispose();
      closeSocket();
      disposeTerminal();
    };
  }, [
    closeSocket,
    disposeTerminal,
    fitAddonRef,
    fitAndReport,
    isRestarting,
    hasSelectedProject,
    minimal,
    selectedProjectKey,
    terminalContainerRef,
    terminalRef,
    wsRef,
  ]);

  useEffect(() => {
    isDarkModeRef.current = isDarkMode;
    paletteRef.current = palette;

    const currentTerminal = terminalRef.current;
    if (!currentTerminal) {
      return;
    }

    const colors = getTerminalColors(palette, isDarkMode);
    currentTerminal.options.theme = colors.theme;
    currentTerminal.options.minimumContrastRatio = colors.minimumContrastRatio;
  }, [isDarkMode, palette, terminalRef]);

  // A font change alters the cell size, so the columns are recomputed (and sent
  // to the pty) once the new font is set.
  useEffect(() => {
    fontRef.current = { fontFamily, fontSize };

    const currentTerminal = terminalRef.current;
    if (!currentTerminal) {
      return;
    }

    // Nothing changed since the terminal was created with these values.
    if (currentTerminal.options.fontFamily === fontFamily && currentTerminal.options.fontSize === fontSize) {
      return;
    }

    currentTerminal.options.fontFamily = fontFamily;
    currentTerminal.options.fontSize = fontSize;
    fitAndReport();
  }, [fitAndReport, fontFamily, fontSize, terminalRef]);

  return {
    isInitialized,
    clearTerminalScreen,
    disposeTerminal,
  };
}
