import assert from 'node:assert/strict';
import test from 'node:test';

import { createTuiScreen } from '@/modules/websocket/services/tui-screen.js';

// The looks claude 2.1.347 gives its rows in a 24-bit terminal.
const ESC = String.fromCharCode(27);
const look = (code: string, text: string) => `${ESC}[${code}m${text}${ESC}[0m`;
const grey = (text: string) => look('38;2;153;153;153', text);
const bold = (text: string) => look('1', text);
const code = (text: string) => look('38;2;177;185;249', text);
const DOT = look('38;2;255;255;255', '●');
const SPINNER = look('38;2;215;119;87', '✢ Scurrying… (10s · ↓ 859 tokens)');
const PERSON = `${grey('❯')} fanne uno solo`;

async function liveText(...rows: string[]) {
  const screen = createTuiScreen({ cols: 80, rows: 24 });
  const drawn = screen.nextChange(1_000);
  screen.write(rows.join('\r\n'));
  await drawn;
  return screen.state().liveText ?? null;
}

test('the text above the spinner is read as Markdown: wrapped rows joined, lists, bold and code kept', async () => {
  assert.equal(await liveText(
    PERSON, '',
    `${DOT} Creo un solo repository, ${code('mibeauty-app')}, perché serve`, `  all'app. ${grey('· summary')}`, '',
    `  - ${bold('Agenda:')} sul sito.`, `  - ${bold('Rendiconto:')} sul telefono.`, '', SPINNER,
  ), 'Creo un solo repository, `mibeauty-app`, perché serve all\'app.\n\n- **Agenda:** sul sito.\n- **Rendiconto:** sul telefono.');
});

test('tools, their notes and their progress are not a text', async () => {
  assert.equal(await liveText(
    PERSON, '', `${DOT} Parto dalla agenda.`, '', `  ${grey('Read 2 files, ran 6 shell commands')}`, '',
    `${grey('●')} ${grey('Task "npm test" still running in background')}`, '',
    `${DOT} ${bold('Bash')}(npm test)`, '  ⎿  ok', '', `${DOT} Running ${bold('1')} shell command…`, '', SPINNER,
  ), 'Parto dalla agenda.');
});

test('a tool at work, whose grey dot blinks, never replaces the text nor joins it', async () => {
  const rows = (dot: string) => [PERSON, '', `${DOT} Parto dalla agenda.`, '', `${dot} Controllo gli orari`, `  ${grey('⎿  $ sleep 8')}`, '', SPINNER];
  assert.equal(await liveText(...rows(grey('●'))), 'Parto dalla agenda.');
  assert.equal(await liveText(...rows(grey(' '))), 'Parto dalla agenda.');
  assert.equal(await liveText(...rows(' ')), 'Parto dalla agenda.');
  assert.equal(await liveText(PERSON, '', `${DOT} Parto dalla agenda.`, '', `${grey('●')} Working…`, '', SPINNER), 'Parto dalla agenda.');
});

test('a notice that background work ended or reported is not a text', async () => {
  const notices = [
    ['Background command "npm test" completed (exit code 0)'],
    ['Background command "cd /d/app; npm run build -- --mode production --out', '  dist" failed with exit code 1'],
    ['Agent "Survey the repo" finished'],
    ['Dynamic workflow "audit" completed'],
    ['Monitor event: "deploy log"'],
    ['MCP task kcNrngq (browser/wait) completed.'],
  ];
  for (const dot of [DOT, look('38;2;78;186;101', '●')]) {
    for (const [first, ...rest] of notices) {
      const notice = [`${dot} ${first}`, ...rest];
      assert.equal(await liveText(PERSON, '', `${DOT} Parto dalla agenda.`, '', ...notice, '', SPINNER), 'Parto dalla agenda.');
      assert.equal(await liveText(PERSON, '', ...notice, '', SPINNER), null);
    }
  }
  // A reply that only speaks of one is still a text.
  assert.equal(await liveText(PERSON, '', `${DOT} Background command finito, ora i test.`, '', SPINNER), 'Background command finito, ora i test.');
});

test('a text whose first row has left the screen stays, until the turn is over', async () => {
  const screen = createTuiScreen({ cols: 80, rows: 8 });
  const draw = async (...rows: string[]) => {
    const drawn = screen.nextChange(1_000);
    screen.write(`${ESC}[2J${ESC}[H${rows.join('\r\n')}`);
    await drawn;
    return screen.state().liveText ?? null;
  };
  assert.equal(await draw(PERSON, '', `${DOT} Una spiegazione lunga.`, '', SPINNER), 'Una spiegazione lunga.');
  assert.equal(await draw('  riga 7', '  riga 8', '', SPINNER), 'Una spiegazione lunga.');
  assert.equal(await draw('  riga 7', '  riga 8', '', grey('✻ Brewed for 8s · done 18:51')), null);
});

test('nothing while the person waits for the first words, nor once the turn is over', async () => {
  assert.equal(await liveText(`${DOT} La risposta di prima.`, '', PERSON, '', SPINNER), null);
  assert.equal(await liveText(PERSON, '', `${DOT} Fatto.`, '', grey('✻ Brewed for 8s · done 18:51')), null);
});
