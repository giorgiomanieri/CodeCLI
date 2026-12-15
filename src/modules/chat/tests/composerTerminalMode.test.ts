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
    setResumeHandler: () => () => undefined,
    ensureReady: () => Promise.resolve(ready),
  };
};

const renderComposer = (options: {
  session?: ProjectSession | null;
  terminalInput: ChatTerminalInput | null;
  isLoading?: boolean;
  supportsSideQuestions?: boolean;
}) => {
  const sent: Array<{ type: string }> = [];
  const messages: Array<{ type: string; content: unknown }> = [];
  const view = renderHook(({ session }: { session: ProjectSession | null }) =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: session,
      currentSessionId: session?.id ?? null,
      provider: 'claude',
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      isLoading: options.isLoading ?? false,
      canAbortSession: false,
      tokenBudget: null,
      isConnected: true,
      supportsSideQuestions: options.supportsSideQuestions ?? false,
      terminalInput: options.terminalInput,
      sendMessage: (message) => { sent.push(message as { type: string }); },
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message as { type: string; content: unknown }); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
  { initialProps: { session: options.session === undefined ? SESSION : options.session } });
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

const flushEnter = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });

test('an answer pressed on a question goes to the terminal and leaves the draft alone', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('una bozza'); });

  await act(async () => { await view.result.current.sendAnswer('Sì'); });
  await flushEnter();

  assert.ok(bridge.written.join('').includes('Sì'));
  assert.ok(!bridge.written.join('').includes('bozza'));
  assert.equal(view.result.current.input, 'una bozza');
  assert.deepEqual(sent.filter((message) => message.type === 'chat.send'), []);
});

test('submit sends text to the terminal bridge and not through chat.send', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);
  await flushEnter();

  // Enter goes as its own write a moment later: the CLI would otherwise read
  // a key arriving in the same chunk as the text as part of a paste.
  assert.deepEqual(bridge.written, ['ciao', '\r']);
  assert.deepEqual(sent, [], 'no chat turn is started');
  assert.equal(view.result.current.input, '');
});

test('a new chat in terminal mode allocates no session', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ session: null, terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);
  await flushEnter();

  assert.deepEqual(bridge.written, ['ciao', '\r']);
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
  await flushEnter();

  assert.deepEqual(bridge.written, ['\x1b[200~cosa vedi? /home/u/.cloudcli/assets/a.png\x1b[201~', '\r']);
  assert.deepEqual(sent, []);
  assert.equal(view.result.current.attachedFiles.length, 0);
});

test('submit with the terminal gone and not resumable keeps the text and sends nothing', async () => {
  const bridge = createFakeBridge(false);
  const { view, sent, messages } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.deepEqual(bridge.written, []);
  assert.deepEqual(sent, [], 'no chat turn is started instead');
  assert.equal(view.result.current.input, 'ciao', 'the text stays for the retry');
  assert.equal(view.result.current.resumeFailed, true, 'the failed resume is explained');
  assert.deepEqual(messages, []);
});

test('slash commands go to the terminal untouched', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('/plan'); });

  await submit(view);
  await flushEnter();

  assert.deepEqual(bridge.written, ['/plan', '\r']);
  assert.deepEqual(sent, []);
});

test('/clear picked from the menu empties the context in the terminal, not only in the app', async () => {
  fetchMock.mockImplementation((url: string) => Promise.resolve(jsonResponse(
    String(url).includes('/commands/execute') ? { type: 'builtin', action: 'clear', data: {} } : [],
  )));
  const bridge = createFakeBridge(true);
  const { view } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('/clear'); });
  await act(async () => { view.result.current.handleCommandSelect({ name: '/clear', namespace: 'builtin', metadata: { type: 'builtin' } } as never, 0, false); });
  await flushEnter();

  assert.match(bridge.written.join(''), /\/clear/);
  assert.equal(view.result.current.input, '');
});

test('split view with send to terminal off is a read-only mirror', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent, messages } = renderComposer({ terminalInput: { bridge, enabled: false } });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.deepEqual(bridge.written, []);
  assert.deepEqual(sent, [], 'a chat turn would be a second writer on the session the CLI holds');
  assert.equal(view.result.current.input, 'ciao');
  assert.ok(messages.some((message) => message.type === 'error'));
});

test('outside split view the composer keeps the existing chat.send path', async () => {
  const { view, sent } = renderComposer({ terminalInput: null });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);

  assert.equal(sent.filter((message) => message.type === 'chat.send').length, 1);
});

test('a busy session still sends to the terminal, which queues it as the CLI does', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true }, isLoading: true });
  await act(async () => { view.result.current.setInput('ciao'); });

  await submit(view);
  await flushEnter();

  assert.ok(bridge.written.join('').includes('ciao'), 'the text reaches the terminal');
  assert.equal(sent.filter((message) => message.type === 'chat.send').length, 0, 'no chat turn is started');
});

test('/btw goes to the side questions panel, never to the terminal', async () => {
  const bridge = createFakeBridge(true);
  const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true }, supportsSideQuestions: true });
  await act(async () => { view.result.current.setInput('/btw che ore sono?'); });

  await submit(view);
  await flushEnter();

  assert.deepEqual(bridge.written, [], 'a side question never writes to the terminal');
  const frames = sent.filter((message) => message.type === 'chat.side_question');
  assert.equal(frames.length, 1, 'it is asked on the side instead');
  assert.equal(sent.filter((message) => message.type === 'chat.send').length, 0);
});

test('switching chat during the upload sends nothing to the terminal', async () => {
  let finishUpload: (response: Response) => void = () => undefined;
  fetchMock.mockImplementation((url: RequestInfo | URL) => (
    String(url) === '/api/assets/files'
      ? new Promise<Response>((resolve) => { finishUpload = resolve; })
      : Promise.resolve(jsonResponse([]))
  ));
  const bridge = createFakeBridge(true);
  const { view } = renderComposer({ terminalInput: { bridge, enabled: true } });
  await act(async () => {
    view.result.current.setInput('cosa vedi?');
    const image = new File(['x'], 'a.png', { type: 'image/png' });
    view.result.current.handlePaste({
      clipboardData: { items: [{ type: 'image/png', getAsFile: () => image }], files: [] },
    } as never);
  });

  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    pending = view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
  await act(async () => { view.rerender({ session: { id: 'session-2' } as ProjectSession }); });
  await act(async () => {
    finishUpload(jsonResponse({ attachments: [{ path: '/abs/a.png', mimeType: 'image/png' }] }));
    await pending;
  });
  await flushEnter();

  assert.deepEqual(bridge.written, [], 'the message belonged to the chat that was left');
});

test('a message sent to a busy terminal shows in the chat at once; a command does not', async () => {
  const bridge = createFakeBridge(true);
  const { view, messages } = renderComposer({ isLoading: true, terminalInput: { bridge, enabled: true } });
  await act(async () => { view.result.current.setInput('quanto manca?'); });
  await submit(view);
  await flushEnter();
  assert.deepEqual(messages.map(({ type, content }) => [type, content]), [['user', 'quanto manca?']]);

  await act(async () => { view.result.current.setInput('/compact'); });
  await submit(view);
  await flushEnter();
  assert.equal(messages.length, 1);
});

test('Stop ends a turn of the terminal with Esc, and writes nothing when no turn runs', () => {
  for (const isLoading of [true, false]) {
    const bridge = createFakeBridge(true);
    const { view, sent } = renderComposer({ terminalInput: { bridge, enabled: true }, isLoading });
    act(() => { view.result.current.handleAbortSession(); });
    assert.deepEqual(bridge.written, isLoading ? ['\x1b'] : []);
    assert.deepEqual(sent, [], 'there is no run of the server to abort');
  }
});
