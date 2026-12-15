import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { Markdown } from '@/modules/chat/transcript/Markdown';
import { readFilePath } from '@/modules/chat/utils/remarkFilePaths';

const { revealPath } = vi.hoisted(() => ({ revealPath: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { system: { revealPath } } }));
vi.mock('@/modules/command-palette', () => ({ usePaletteOps: () => ({ openFileInEditor: vi.fn(), openDirectory: vi.fn() }) }));

beforeEach(async () => {
  await i18n.changeLanguage('it');
  revealPath.mockReset().mockResolvedValue({ ok: true });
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
