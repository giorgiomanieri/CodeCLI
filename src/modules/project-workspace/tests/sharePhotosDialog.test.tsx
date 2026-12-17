import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import SharePhotosDialog from '@/modules/project-workspace/SharePhotosDialog';
import { takeSharedFiles } from '@/shared/sharedFiles';

const server = vi.hoisted(() => ({ recent: vi.fn() }));
vi.mock('@/shared/api', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  api: { recentConversations: server.recent },
}));

const session = (sessionId: string, sessionTitle: string, projectDisplayName: string) => ({ sessionId, sessionTitle, projectDisplayName, provider: 'claude', projectId: 'p', createdAt: null, lastActivity: null });
const bridge: { postMessage: () => void; onmessage: ((event: { data: string }) => void) | null } = { postMessage: vi.fn(), onmessage: null };
const share = () => act(async () => {
  bridge.onmessage?.({ data: JSON.stringify({ name: 'a.jpg', type: 'image/jpeg', data: btoa('uno'), remaining: 0 }) });
});

beforeEach(async () => {
  await i18n.changeLanguage('it');
  vi.stubGlobal('codecliShare', bridge);
  // jsdom ships neither, and the list uses them.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  server.recent.mockImplementation(async () => new Response(JSON.stringify({
    success: true, data: { conversations: [session('s1', 'Regia', 'Pianeta'), session('s2', 'App', 'CodeCLI')] },
  })));
});
afterEach(() => { vi.unstubAllGlobals(); });

test('a shared photo asks for its session and goes only to the one chosen', async () => {
  const onChoose = vi.fn();
  render(<SharePhotosDialog activeSessionId="s1" onChoose={onChoose} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  await share();
  expect(screen.getByText('Pianeta')).toBeTruthy();
  expect(screen.getAllByText('Aperta').length).toBe(1);

  fireEvent.click(screen.getByText('App'));
  expect(onChoose).toHaveBeenCalledWith('s2');
  expect(takeSharedFiles('s1')).toEqual([]);
  expect(takeSharedFiles('s2').map((file) => file.name)).toEqual(['a.jpg']);
  // Taken once.
  expect(takeSharedFiles('s2')).toEqual([]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('closing the list gives the photo up', async () => {
  const onChoose = vi.fn();
  render(<SharePhotosDialog activeSessionId={null} onChoose={onChoose} />);
  await share();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onChoose).not.toHaveBeenCalled();
});

test('without the list it says so, and can try again', async () => {
  server.recent.mockImplementationOnce(async () => { throw new Error('offline'); });
  render(<SharePhotosDialog activeSessionId={null} onChoose={vi.fn()} />);
  await share();
  expect(screen.getByRole('alert')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Riprova' })); });
  expect(screen.getByText('Regia')).toBeTruthy();
});
