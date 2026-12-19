import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { Markdown } from '@/modules/chat/transcript/Markdown';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';
import { readFilePath } from '@/modules/chat/utils/remarkFilePaths';

const { revealPath, sessionImage } = vi.hoisted(() => ({ revealPath: vi.fn(), sessionImage: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { system: { revealPath }, sessionImage } }));
vi.mock('@/modules/command-palette', () => ({ usePaletteOps: () => ({ openFileInEditor: vi.fn(), openDirectory: vi.fn() }) }));

beforeEach(async () => {
  await i18n.changeLanguage('it');
  revealPath.mockReset().mockResolvedValue({ ok: true });
  sessionImage.mockReset().mockResolvedValue({ ok: true, blob: async () => new Blob(['x']) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('only paths are recognized in inline code', () => {
  expect(readFilePath('D:\\Claude\\My App\\Setup-1.0.exe')).toBe('D:\\Claude\\My App\\Setup-1.0.exe');
  expect(readFilePath('src/shared/api.ts:12:3')).toBe('src/shared/api.ts');
  expect(readFilePath('~/.claude/settings.json')).toBe('~/.claude/settings.json');
  for (const code of ['npm run build', 'and/or', 'application/json', 'https://example.com/a.ts', '/compact', 'api.ts', '<T>/a.ts']) {
    expect(readFilePath(code), code).toBeNull();
  }
});

test('a click shows the path, in inline code and in the text', async () => {
  render(<Markdown>{'Apri `D:\\App\\a b.exe` oppure C:\\Temp\\log.txt.'}</Markdown>);
  const [code, text] = screen.getAllByRole('button');
  fireEvent.click(code);
  fireEvent.keyDown(text, { key: 'Enter' });
  await waitFor(() => expect(revealPath).toHaveBeenCalledTimes(2));
  expect(revealPath.mock.calls.map(([path]) => path)).toEqual(['D:\\App\\a b.exe', 'C:\\Temp\\log.txt']);
});

test('the desktop app opens the window itself, with the full path', async () => {
  const reveal = vi.fn(async () => undefined);
  vi.stubGlobal('codecliDesktopFolders', { reveal });
  revealPath.mockResolvedValue({ ok: true, json: async () => ({ data: { path: 'D:\\App\\src\\a.ts' } }) });
  render(<Markdown>{'`src/a.ts`'}</Markdown>);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(reveal).toHaveBeenCalledWith('D:\\App\\src\\a.ts'));
  expect(revealPath).toHaveBeenCalledWith('src/a.ts', null, true);
});

test('a path that is not there says so', async () => {
  revealPath.mockResolvedValue({ ok: false });
  render(<Markdown>{'`C:/manca.txt`'}</Markdown>);
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByText('Non trovato')).toBeTruthy();
});

test('links and code blocks stay as they are', () => {
  render(<Markdown>{'[`src/a/b.ts`](src/a/b.ts)\n\n```\nC:\\Temp\\a.txt\n```'}</Markdown>);
  expect(screen.queryAllByTitle('Mostra in Esplora file')).toHaveLength(0);
  expect(screen.getAllByRole('link')).toHaveLength(1);
});

test('from another device a path is plain code', () => {
  vi.stubGlobal('location', { ...window.location, hostname: '192.168.1.5' });
  render(<Markdown>{'`C:/a.txt`'}</Markdown>);
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

const renderInSession = (text: string) => render(
  <TranscriptSessionContext.Provider value={{ sessionId: 's1' }}><Markdown>{text}</Markdown></TranscriptSessionContext.Provider>,
);

test('an image path opens the image in the app, also from another device', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:image');
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('location', { ...window.location, hostname: '192.168.1.5' });
  renderInSession('`C:/shots/a.png`');
  fireEvent.click(screen.getByTitle("Apri l'anteprima"));
  expect((await screen.findByAltText('C:/shots/a.png')).getAttribute('src')).toBe('blob:image');
  expect(sessionImage).toHaveBeenCalledWith('s1', 'C:/shots/a.png');
  expect(revealPath).not.toHaveBeenCalled();
});

test('an image that cannot be shown is looked for in its folder', async () => {
  sessionImage.mockResolvedValue({ ok: false });
  renderInSession('`C:/shots/a.png`');
  fireEvent.click(screen.getByTitle("Apri l'anteprima"));
  await waitFor(() => expect(revealPath).toHaveBeenCalledTimes(1));
});

test('home and system paths in the text are shown too, but not inside a URL', async () => {
  render(<Markdown>{'Leggi ~/.claude/projects/a.jsonl e /Users/me/notes.md, non https://x.dev/home/a.ts'}</Markdown>);
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(2);
  buttons.forEach((button) => fireEvent.click(button));
  await waitFor(() => expect(revealPath).toHaveBeenCalledTimes(2));
  expect(revealPath.mock.calls.map(([path]) => path)).toEqual(['~/.claude/projects/a.jsonl', '/Users/me/notes.md']);
});
