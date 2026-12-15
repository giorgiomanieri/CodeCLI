import { type MutableRefObject, useCallback } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  Check,
  Clipboard,
  Eraser,
  ListTodo,
  type LucideIcon,
  Repeat,
  ScrollText,
  Square,
  TextCursorInput,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Terminal } from '@xterm/xterm';

import { sendSocketMessage } from '@/modules/shell/utils/socket';

/** What runs in the terminal: it decides which functions have a button. */
export type TerminalKind = 'claude' | 'agent' | 'plain';

/** One function of the terminal; `keys` is the key it stands for, shown in the tooltip. */
type TerminalAction = { id: string; keys: string; sequence: string; icon: LucideIcon; kinds: TerminalKind[] };

const ACTIONS: TerminalAction[] = [
  { id: 'confirm', keys: 'Enter', sequence: '\r', icon: Check, kinds: ['claude', 'agent', 'plain'] },
  { id: 'interrupt', keys: 'Esc', sequence: '\x1b', icon: Square, kinds: ['claude', 'agent'] },
  { id: 'stopCommand', keys: 'Ctrl+C', sequence: '\x03', icon: Square, kinds: ['plain'] },
  { id: 'changeMode', keys: 'Shift+Tab', sequence: '\x1b[Z', icon: Repeat, kinds: ['claude'] },
  { id: 'details', keys: 'Ctrl+O', sequence: '\x0f', icon: ScrollText, kinds: ['claude'] },
  { id: 'background', keys: 'Ctrl+B', sequence: '\x02', icon: Activity, kinds: ['claude'] },
  { id: 'tasks', keys: 'Ctrl+T', sequence: '\x14', icon: ListTodo, kinds: ['claude'] },
  { id: 'complete', keys: 'Tab', sequence: '\t', icon: TextCursorInput, kinds: ['claude', 'agent', 'plain'] },
  { id: 'clearScreen', keys: 'Ctrl+L', sequence: '\x0c', icon: Eraser, kinds: ['plain'] },
  { id: 'cancel', keys: 'Ctrl+C', sequence: '\x03', icon: Ban, kinds: ['claude', 'agent'] },
];

const ARROWS: Omit<TerminalAction, 'keys' | 'kinds'>[] = [
  { id: 'arrowUp', sequence: '\x1b[A', icon: ArrowUp },
  { id: 'arrowDown', sequence: '\x1b[B', icon: ArrowDown },
  { id: 'arrowLeft', sequence: '\x1b[D', icon: ArrowLeft },
  { id: 'arrowRight', sequence: '\x1b[C', icon: ArrowRight },
];

type TerminalShortcutsPanelProps = {
  wsRef: MutableRefObject<WebSocket | null>;
  terminalRef: MutableRefObject<Terminal | null>;
  isConnected: boolean;
  kind: TerminalKind;
  /** Only on small screens, over the terminal: for the sign-in shell, which has no room for a bar. */
  smallScreensOnly?: boolean;
};

// The terminal keeps the focus, and a phone its keyboard, while a button is pressed.
const preventFocusSteal = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();

const BUTTON =
  'flex shrink-0 select-none items-center gap-1.5 rounded-md border border-border bg-muted px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/70 active:border-blue-600 active:bg-blue-600 active:text-white disabled:cursor-not-allowed disabled:opacity-40';

/** Rendered by Shell's full and minimal views: a button for each function of the terminal, instead of its key. */
export default function TerminalShortcutsPanel({
  wsRef,
  terminalRef,
  isConnected,
  kind,
  smallScreensOnly = false,
}: TerminalShortcutsPanelProps) {
  const { t } = useTranslation('settings');

  const sendInput = useCallback(
    (data: string) => {
      sendSocketMessage(wsRef.current, { type: 'input', data });
    },
    [wsRef],
  );

  const scrollToBottom = useCallback(() => {
    terminalRef.current?.scrollToBottom();
  }, [terminalRef]);

  const pasteFromClipboard = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      return;
    }

    try {
      const text = await navigator.clipboard.readText();
      if (text.length > 0) {
        sendInput(text);
      }
    } catch {
      // Ignore clipboard permission errors.
    }
  }, [sendInput]);

  const renderButton = (id: string, Icon: LucideIcon, onClick: () => void, options: { keys?: string; iconOnly?: boolean } = {}) => {
    const label = t(`terminalShortcuts.${id}`);
    return (
      <button
        type="button"
        key={id}
        onPointerDown={preventFocusSteal}
        onMouseDown={preventFocusSteal}
        onClick={onClick}
        disabled={!isConnected}
        className={BUTTON}
        title={options.keys ? `${label} (${options.keys})` : label}
        aria-label={label}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {!options.iconOnly && <span>{label}</span>}
      </button>
    );
  };

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 px-2 ${
        smallScreensOnly ? 'md:hidden' : 'md:pointer-events-auto md:static md:shrink-0 md:px-0'
      }`}
    >
      <div
        role="toolbar"
        aria-label={t('terminalShortcuts.title')}
        className="pointer-events-auto flex items-center gap-1 overflow-x-auto rounded-lg border border-border bg-card/95 px-1.5 py-1.5 shadow-lg backdrop-blur-sm [-webkit-overflow-scrolling:touch] [scrollbar-width:none] md:flex-wrap md:rounded-none md:border-x-0 md:border-b-0 md:shadow-none [&::-webkit-scrollbar]:hidden"
      >
        {ACTIONS.filter((action) => action.kinds.includes(kind)).map((action) => (
          renderButton(action.id, action.icon, () => sendInput(action.sequence), { keys: action.keys })
        ))}
        {ARROWS.map((arrow) => renderButton(arrow.id, arrow.icon, () => sendInput(arrow.sequence), { iconOnly: true }))}
        {renderButton('paste', Clipboard, () => { void pasteFromClipboard(); })}
        {renderButton('scrollDown', ArrowDownToLine, scrollToBottom, { iconOnly: true })}
      </div>
    </div>
  );
}
