/**
 * Claude Code TUI screens shaped like the real output of claude 2.1.x (Ink: ANSI colours, box
 * drawing, CRLF), shared by the tui-dialog tests. Every visible string below is one claude.exe
 * 2.1.347 really prints; INVENTED_MENU holds strings it never prints.
 */

const box = (line: string) => `\x1b[38;5;174m│\x1b[39m ${line} \x1b[38;5;174m│\x1b[39m\r\n`;
const top = '\x1b[2K\x1b[1A\x1b[2K\x1b[G\x1b[38;5;174m╭──────────────────────────────────────────────╮\x1b[39m\r\n';
const bottom = '\x1b[38;5;174m╰──────────────────────────────────────────────╯\x1b[39m\r\n';

export const PERMISSION_DIALOG = [
  top,
  box('\x1b[1mBash command\x1b[22m'),
  box('  mkdir x'),
  box('Do you want to proceed?'),
  box('\x1b[36m❯\x1b[39m \x1b[36m1. Yes\x1b[39m'),
  box("  2. Yes, and don't ask again for \x1b[1mmkdir\x1b[22m commands in D:\\proj"),
  box('  3. No, and tell Claude what to do differently (\x1b[1mesc\x1b[22m)'),
  bottom,
  '\x1b[2m  esc to cancel\x1b[22m\r\n',
].join('');

export const FETCH_DIALOG = [
  top,
  box('\x1b[1mFetch\x1b[22m'),
  box('  https://example.com/docs'),
  box('Do you want to allow Claude to fetch this content?'),
  box('\x1b[36m❯ 1. Yes\x1b[39m'),
  box("  2. Yes, and don't ask again for example.com"),
  box('  3. No, and tell Claude what to do differently (esc)'),
  bottom,
].join('');

export const CONNECTION_DIALOG = [
  top,
  box('Network request to api.example.com:443'),
  box('Do you want to allow this connection?'),
  box('\x1b[36m❯ 1. Yes\x1b[39m'),
  box('  2. No, and tell Claude what to do differently (esc)'),
  bottom,
].join('');

export const API_KEY_DIALOG = [
  top,
  box('Detected a custom API key in your environment'),
  box('Do you want to use this API key?'),
  box('  1. Yes'),
  box('\x1b[36m❯ 2. No (recommended)\x1b[39m'),
  bottom,
].join('');

export const PLAN_EXIT_DIALOG = [
  top,
  box('Ready to code?'),
  box('Would you like to proceed?'),
  box('\x1b[36m❯ 1. Yes, and auto-accept edits\x1b[39m'),
  box('  2. Yes, and manually approve edits'),
  box('  3. No, keep planning'),
  bottom,
].join('');

// An AskUserQuestion menu: answered through the hooks' card, not recognised here.
export const QUESTION_MENU = [
  '\x1b[2K\x1b[G ☐ Colore \r\n\r\n',
  'Quale colore preferisci?\r\n\r\n',
  '\x1b[36m❯ 1. Verde\x1b[39m\r\n',
  '  2. Rosso\r\n',
  '  3. Type something.\r\n\r\n',
  '\x1b[2menter to send · esc to go back\x1b[22m\r\n',
].join('');

// Strings claude never prints: a detector keyed on them never fires on a real TUI.
export const INVENTED_MENU = [
  '\x1b[36m❯ 1. Verde\x1b[39m\r\n',
  '  2. Rosso\r\n',
  '\x1b[2mEnter to select · ↑/↓ to navigate · Esc to cancel\x1b[22m\r\n',
].join('');

export const IDLE_PROMPT = [
  '\x1b[2K\x1b[G\x1b[2m╭──────────────────────────────────────────────╮\x1b[22m\r\n',
  '\x1b[2m│\x1b[22m > \x1b[7m \x1b[27m                                         \x1b[2m│\x1b[22m\r\n',
  '\x1b[2m╰──────────────────────────────────────────────╯\x1b[22m\r\n',
  '  \x1b[2m? for shortcuts\x1b[22m\r\n',
].join('');

export const BYPASS_PROMPT = [
  '\x1b[2K\x1b[G\x1b[2m╭──────────────────────────────────────────────╮\x1b[22m\r\n',
  '\x1b[2m│\x1b[22m > \x1b[7m \x1b[27m                                         \x1b[2m│\x1b[22m\r\n',
  '\x1b[2m╰──────────────────────────────────────────────╯\x1b[22m\r\n',
  '  \x1b[31m⏵⏵ bypass permissions on\x1b[39m \x1b[2m(shift+tab to cycle)\x1b[22m\r\n',
].join('');

// The spinner line of a turn at work: none of the dialog's strings, none of the prompt's.
export const WORKING = '\x1b[2K\x1b[G\x1b[38;5;174m✻\x1b[39m Thinking… \x1b[2m(12s · ↑ 1.2k tokens)\x1b[22m';

// The person's text as the TUI echoes it in its input box.
export const echoInInputBox = (text: string) => [
  '\x1b[2K\x1b[G\x1b[2m╭──────────────────────────────────────────────╮\x1b[22m\r\n',
  ...text.split('\n').map((line, index) => `\x1b[2m│\x1b[22m ${index === 0 ? '>' : ' '} ${line} \x1b[2m│\x1b[22m\r\n`),
  '\x1b[2m╰──────────────────────────────────────────────╯\x1b[22m\r\n',
].join('');

// The whole first output of claude 2.1.347 in a folder never opened before, as the pty gave it: words
// are placed with cursor moves, so without a rendered screen the text has no spaces.
export const TRUST_DIALOG_RAW = "\u001b[?9001h\u001b[?1004h\u001b[?25l\u001b[2J\u001b[m\u001b[H\u001b]0;claude\u0007\u001b[?25h\u001b[?2004h\u001b[?2031h\u001b[?1004h\u001b[>0q\u001b[?u\u001b]7501;?\u0007\u001b[?25l\u001b[38;2;255;193;7m\n────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────\u001b[1m\u001b[3;2HAccessing\u001b[1Cworkspace:\u001b[m\u001b[1m\u001b[5;2HC:\\work\\new-project\u001b[22m\u001b[7;2HQuick\u001b[1Csafety\u001b[1Ccheck:\u001b[1CIs\u001b[1Cthis\u001b[1Ca\u001b[1Cproject\u001b[1Cyou\u001b[1Ccreated\u001b[1Cor\u001b[1Cone\u001b[1Cyou\u001b[1Ctrust?\u001b[1C(Like\u001b[1Cyour\u001b[1Cown\u001b[1Ccode,\u001b[1Ca\u001b[1Cwell-known\u001b[1Copen\u001b[1Csource\u001b[8;2Hproject,\u001b[1Cor\u001b[1Cwork\u001b[1Cfrom\u001b[1Cyour\u001b[1Cteam).\u001b[1CIf\u001b[1Cnot,\u001b[1Ctake\u001b[1Ca\u001b[1Cmoment\u001b[1Cto\u001b[1Creview\u001b[1Cwhat's\u001b[1Cin\u001b[1Cthis\u001b[1Cfolder\u001b[1Cfirst.\u001b[10;2HClaude\u001b[1CCode'll\u001b[1Cbe\u001b[1Cable\u001b[1Cto\u001b[1Cread,\u001b[1Cedit,\u001b[1Cand\u001b[1Cexecute\u001b[1Cfiles\u001b[1Chere.\u001b[12;2HFiles\u001b[1Chere\u001b[1Ccan\u001b[1Crun\u001b[1Ccode\u001b[1Cand\u001b[1Cchange\u001b[1Csettings\u001b[1Cwithout\u001b[1Casking.\u001b[38;2;153;153;153m\u001b]8;id=u-zaxmda%5166649326141359084;https://code.claude.com/docs/en/security\u001b\\\u001b[1CSecurity guide\u001b[38;2;177;185;249m\u001b]8;;\u001b\\\u001b[14;2H❯\u001b[1CNo,\u001b[1Cexit\u001b[m\u001b[15;4HYes,\u001b[1CI\u001b[1Ctrust\u001b[1Cthis\u001b[1Cfolder\u001b[38;2;153;153;153m\u001b[17;2Henter\u001b[1Cto\u001b[1Cconfirm\u001b[1C·\u001b[1Cesc\u001b[1Cto\u001b[1Ccancel";
