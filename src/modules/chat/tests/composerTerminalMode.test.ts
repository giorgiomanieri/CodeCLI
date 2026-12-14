import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type { ChatTerminalInput, PermissionMode, Project, ProjectSession, ShellInputBridge } from '@/shared/types';

/**
 * In split view the composer writes to the terminal beside it instead of
 * starting a chat turn of its own: the Claude CLI keeps handling plan mode,
 * permissions and slash commands, and the chat only mirrors the transcript.
 * Two writers on one session must never happen, so this path never sends
 * `chat.send` and never allocates a session.
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION = { id: 'session-1' } as ProjectSession;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type FakeBridge = ShellInputBridge & { written: string[] };

const createFakeBridge = (ready: boolean): FakeBridge => {
  const written: string[] = [];
  return {
    written,
    attach: () => () => undefined,
    send: (data) => {
      if (!ready) return false;
      written.push(data);
      return true;
    },
    isReady: () => ready,
    subscribe: () => () => undefined,
  };
};

const renderComposer = (options: { session?: ProjectSession | null; terminalInput: ChatTerminalInput | null }) => {
  const sent: Array<{ type: string }> = [];
  const messages: Array<{ type: string; content: unknown }> = [];
  const view = renderHook(() =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: options.session === undefined ? SESSION : options.session,
      currentSessionId: options.session === undefined ? SESSION.id : options.session?.id ?? null,
      provider: 'claude',
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      isLoading: false,
      canAbortSession: false,
      tokenBudget: null,
      isConnected: true,
      terminalInput: options.terminalInput,
      sendMessage: (message) => { sent.push(message as { type: string }); },
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message as { type: string; content: unknown }); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
  );
  return { view, sent, messages };
};

const submit = async (view: ReturnType<typeof renderComposer>['view']) => {
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(() => Promise.resolve(jsonResponse([])));
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  resetChatDrafts();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetChatDrafts();
});

test('submit sends text to the terminal bridge and not through chat.send', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.deepEqual(bridge.written, ['ciao\r']);
  assert.deepEqual(sent, [], 'no chat turn is started');
  assert.equal(view.result.current.input, '');
});

test('a new chat in terminal mode allocates no session', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ session: null, terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.deepEqual(bridge.written, ['ciao\r']);
  assert.deepEqual(sent, []);
  assert.equal(
    fetchMock.mock.calls.filter(([url]) => String(url) === '/api/providers/sessions').length,
    0,
    'the terminal creates its own session',
  );
});

test('submit with attachments uploads them and sends their paths to the terminal', async () => {
  fetchMock.mockImplementation((url: RequestInfo | URL) => Promise.resolve(
    String(url) === '/api/assets/files'
      ? jsonResponse({ attachments: [{ path: '/home/u/.cloudcli/assets/a.png', name: 'a.png', mimeType: 'image/png' }] })
      : jsonResponse([]),
  ));
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => {
    view.result.current.setInput('cosa vedi?');
    // A pasted image is how the composer receives most pictures.
    const image = new File(['x'], 'a.png', { type: 'image/png' });
    view.result.current.handlePaste({
      clipboardData: { items: [{ type: 'image/png', getAsFile: () => image }], files: [] },
    } as never);
  });

  await submit(view);

  assert.deepEqual(bridge.written, ['cosa vedi? /home/u/.cloudcli/assets/a.png\r']);
  assert.deepEqual(sent, []);
  assert.equal(view.result.current.attachedFiles.length, 0);
});

test('submit with the terminal not ready keeps the text and sends nothing', async () => {
  const bridge = createFakeBridge(false);
  const { view, sent, messages } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.deepEqual(bridge.written, []);
  assert.deepEqual(sent, [], 'no chat turn is started instead');
  assert.equal(view.result.current.input, 'ciao', 'the text stays for the retry');
  assert.ok(messages.some((message) => message.type === 'error'), 'the refusal is explained');
});

test('slash commands go to the terminal untouched', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('/plan'); });

  await submit(view);

  assert.deepEqual(bridge.written, ['/plan\r']);
  assert.deepEqual(sent, []);
});

test('terminal mode off keeps the existing chat.send path', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: false } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.deepEqual(bridge.written, []);
  assert.equal(sent.filter((message) => message.type === 'chat.send').length, 1);
});
