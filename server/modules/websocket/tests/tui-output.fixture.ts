/** Captured-style output of Claude Code TUI screens, shared by the tui-dialog tests. */

// Output shaped like Claude Code's TUI (Ink): ANSI colours, box drawing, CRLF.
export const PERMISSION_DIALOG = [
  '\x1b[2K\x1b[1A\x1b[2K\x1b[G\x1b[38;5;174m╭──────────────────────────────────────────────╮\x1b[39m\r\n',
  '\x1b[38;5;174m│\x1b[39m \x1b[1mBash command\x1b[22m                                 \x1b[38;5;174m│\x1b[39m\r\n',
  '\x1b[38;5;174m│\x1b[39m   mkdir x                                    \x1b[38;5;174m│\x1b[39m\r\n',
  '\x1b[38;5;174m│\x1b[39m Do you want to proceed?                      \x1b[38;5;174m│\x1b[39m\r\n',
  '\x1b[38;5;174m│\x1b[39m \x1b[36m❯\x1b[39m \x1b[36m1. Yes\x1b[39m                                     \x1b[38;5;174m│\x1b[39m\r\n',
  "\x1b[38;5;174m│\x1b[39m   2. Yes, and don't ask again for \x1b[1mmkdir\x1b[22m commands \x1b[38;5;174m│\x1b[39m\r\n",
  '\x1b[38;5;174m│\x1b[39m   3. No, and tell Claude what to do differently (\x1b[1mesc\x1b[22m) \x1b[38;5;174m│\x1b[39m\r\n',
  '\x1b[38;5;174m╰──────────────────────────────────────────────╯\x1b[39m\r\n',
].join('');

export const QUESTION_MENU = [
  '\x1b[2K\x1b[G ☐ Colore \r\n\r\n',
  'Quale colore preferisci?\r\n\r\n',
  '\x1b[36m❯ 1. Verde\x1b[39m\r\n',
  '  2. Rosso\r\n',
  '  3. Type something.\r\n\r\n',
  '\x1b[2mEnter to select · ↑/↓ to navigate · Esc to cancel\x1b[22m\r\n',
].join('');

export const IDLE_PROMPT = [
  '\x1b[2K\x1b[G\x1b[2m╭──────────────────────────────────────────────╮\x1b[22m\r\n',
  '\x1b[2m│\x1b[22m > \x1b[7m \x1b[27m                                         \x1b[2m│\x1b[22m\r\n',
  '\x1b[2m╰──────────────────────────────────────────────╯\x1b[22m\r\n',
  '  \x1b[2m? for shortcuts\x1b[22m\r\n',
].join('');

export const WORKING = '\x1b[2K\x1b[G\x1b[38;5;174m✻\x1b[39m Thinking… \x1b[2m(12s · esc to interrupt)\x1b[22m';
