import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import { readStoredUiPreferences } from '@/shared/uiPreferences';
import type {
  ChatNewSessionTerminal,
  ChatTerminalInput,
  LLMProvider,
  PermissionMode,
  Project,
  ProjectSession,
  SessionEstablishedContext,
  ShellInputBridge,
  TuiState,
} from '@/shared/types';

/**
 * With "start new sessions in the terminal" on, the first message of a new
 * Claude Code chat does not start a chat turn: the server creates the session
 * with a preassigned Claude id, the Shell beside the chat launches
 * `claude --session-id` for it, and the message is typed into that terminal
 * once it is attached. The chat only mirrors the transcript.
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type PendingCreate = { resolve: (response: Response) => void };

let fetchMock: ReturnType<typeof vi.fn>;
let pendingTerminalCreates: PendingCreate[] = [];

const requestsTo = (target: string) => fetchMock.mock.calls
  .filter(([url, init]) => String(url) === target && (init as RequestInit | undefined)?.method === 'POST');

const releaseTerminalCreate = async () => {
  const waiting = pendingTerminalCreates;
  pendingTerminalCreates = [];
  await act(async () => {
    for (const pending of waiting) {
      pending.resolve(jsonResponse({
        success: true,
        data: { sessionId: 'app-session-1', providerSessionId: '11111111-2222-4333-8444-555555555555' },
      }, 201));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const renderComposer = (options: {
  provider?: LLMProvider;
  newSessionTerminal: ChatNewSessionTerminal | null;
  terminalInput?: ChatTerminalInput | null;
}) => {
  const sent: Array<{ type: string; content?: string }> = [];
  const established: Array<{ sessionId: string; context: SessionEstablishedContext }> = [];
  const view = renderHook(({ session }: { session: ProjectSession | null }) =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: session,
      currentSessionId: session?.id ?? null,
      provider: options.provider ?? 'claude',
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      isLoading: false,
      canAbortSession: false,
      tokenBudget: null,
      isConnected: true,
      terminalInput: options.terminalInput ?? null,
      newSessionTerminal: options.newSessionTerminal,
      sendMessage: (message) => { sent.push(message as { type: string }); },
      onSessionEstablished: (sessionId, context) => { established.push({ sessionId, context }); },
      scrollToBottom: () => undefined,
      addMessage: () => undefined,
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
  { initialProps: { session: null as ProjectSession | null } });
  return { view, sent, established, chatSends: () => sent.filter((message) => message.type === 'chat.send') };
};

const typeAndSubmit = async (view: ReturnType<typeof renderComposer>['view'], text: string) => {
  act(() => {
    view.result.current.handleInputChange({
      target: { value: text, selectionStart: text.length },
    } as never);
  });
  await act(async () => {
    void view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const submitOnly = async (view: ReturnType<typeof renderComposer>['view']) => {
  await act(async () => {
    void view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

// The bridge the workspace shares between the Shell and the composer, reduced
// to what the composer relies on: one sender at a time, and a notice on change.
const createBridge = (): ShellInputBridge => {
  let sender: ((data: string) => boolean) | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    attach(next) {
      sender = next;
      notify();
      return () => {
        if (sender === next) {
          sender = null;
          notify();
        }
      };
    },
    send: (data) => (sender ? sender(data) : false),
    isReady: () => sender !== null,
    setResumeHandler: () => () => undefined,
    ensureReady: () => Promise.resolve(sender !== null),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
};

const createTerminal = () => {
  const bridge = createBridge();
  const written: string[] = [];
  const attach = () => bridge.attach((data) => {
    written.push(data);
    return true;
  });
  const newSessionTerminal: ChatNewSessionTerminal = {
    bridge,
  };
  return { bridge, written, attach, newSessionTerminal };
};

const flushEnter = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });

beforeEach(() => {
  pendingTerminalCreates = [];
  fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/providers/sessions/terminal' && init?.method === 'POST') {
      return new Promise<Response>((resolve) => { pendingTerminalCreates.push({ resolve }); });
    }
    if (String(url) === '/api/providers/sessions' && init?.method === 'POST') {
      return Promise.resolve(jsonResponse({ success: true, data: { sessionId: 'chat-session-1', sessionName: 'hello' } }, 201));
    }
    return Promise.resolve(jsonResponse([]));
  });
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  resetChatDrafts();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetChatDrafts();
});

test('the preference is on by default', () => {
  assert.equal(readStoredUiPreferences().newSessionsInTerminal, true);
});

test('the first message of a new Claude chat creates a terminal session and is typed into its terminal', async () => {
  const terminal = createTerminal();
  const { view, established, chatSends } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'hello terminal');
  assert.equal(requestsTo('/api/providers/sessions/terminal').length, 1);
  const body = JSON.parse(String((requestsTo('/api/providers/sessions/terminal')[0][1] as RequestInit).body));
  assert.equal(body.projectPath, '/tmp/project-one');

  await releaseTerminalCreate();
  assert.deepEqual(established.map((entry) => entry.sessionId), ['app-session-1']);
  assert.equal(established[0].context.provider, 'claude');
  // Nothing is written before the new session's terminal is attached.
  assert.deepEqual(terminal.written, []);

  await act(async () => { terminal.attach(); });
  await flushEnter();

  assert.deepEqual(terminal.written, ['hello terminal', '\r']);
  assert.equal(chatSends().length, 0);
  assert.equal(requestsTo('/api/providers/sessions').length, 0);
  assert.equal(view.result.current.input, '');
});

test('the first message and its Enter go through acknowledged writes, and a refused Enter keeps the draft', async () => {
  const terminal = createTerminal();
  const outcomes = [true, false];
  const delivered: string[] = [];
  terminal.bridge.deliver = async (data: string) => {
    delivered.push(data);
    return outcomes.shift() ?? false;
  };
  const { view } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'hello terminal');
  await releaseTerminalCreate();
  await act(async () => { terminal.attach(); });
  await flushEnter();

  assert.deepEqual(delivered, ['hello terminal', '\r']);
  assert.deepEqual(terminal.written, [], 'nothing goes through the unacknowledged send');
  assert.equal(view.result.current.input, 'hello terminal', 'the draft stays when the Enter did not arrive');
});

test('a security dialog in the new terminal holds the first message until it is answered', async () => {
  const terminal = createTerminal();
  const dialog = { id: 'trust', body: ['Accessing workspace:'], options: [{ label: 'No, exit', selected: true }, { label: 'Yes, I trust this folder', selected: false }] };
  let state: TuiState = { ready: false, dialog };
  terminal.bridge.getTuiState = () => state;
  const { view } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'first prompt');
  await releaseTerminalCreate();
  await act(async () => { terminal.attach(); });
  await flushEnter();
  assert.deepEqual(terminal.written, [], 'nothing may be typed into the dialog');

  state = { ready: true, dialog: null };
  // Any notice of the bridge makes the composer read the state again.
  await act(async () => { terminal.attach(); });
  await flushEnter();
  assert.deepEqual(terminal.written, ['first prompt', '\r']);
});

test('answering "No, exit" to the security dialog keeps the first message as a draft', async () => {
  const terminal = createTerminal();
  terminal.bridge.getTuiState = () => ({ ready: false, dialog: { id: 'trust', body: [], options: [] } });
  const { view } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'first prompt');
  await releaseTerminalCreate();
  let detach = () => undefined as void;
  await act(async () => { detach = terminal.attach(); });
  await act(async () => { detach(); });
  await flushEnter();

  assert.deepEqual(terminal.written, []);
  assert.equal(view.result.current.input, 'first prompt');
});

test('a terminal still attached from before is not mistaken for the new session\'s one', async () => {
  const terminal = createTerminal();
  const detachOld = terminal.attach();
  const { view } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'hello again');
  await releaseTerminalCreate();
  await flushEnter();
  assert.deepEqual(terminal.written, []);

  // The Shell switches to the new session: the old terminal goes, the new one comes.
  await act(async () => { detachOld(); });
  await act(async () => { terminal.attach(); });
  await flushEnter();

  assert.deepEqual(terminal.written, ['hello again', '\r']);
});

test('a second send while the terminal session starts creates no second session', async () => {
  const terminal = createTerminal();
  const { view, established, chatSends } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'only once');
  await submitOnly(view);
  await releaseTerminalCreate();
  await submitOnly(view);
  await submitOnly(view);

  await act(async () => { terminal.attach(); });
  await flushEnter();

  assert.equal(requestsTo('/api/providers/sessions/terminal').length, 1);
  assert.equal(requestsTo('/api/providers/sessions').length, 0);
  assert.deepEqual(established.map((entry) => entry.sessionId), ['app-session-1']);
  assert.deepEqual(terminal.written, ['only once', '\r']);
  assert.equal(chatSends().length, 0);
});

test('with the preference off a new Claude chat takes the chat path as before', async () => {
  const { view, chatSends } = renderComposer({ newSessionTerminal: null });

  await typeAndSubmit(view, 'hello chat');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  assert.equal(requestsTo('/api/providers/sessions/terminal').length, 0);
  assert.equal(requestsTo('/api/providers/sessions').length, 1);
  assert.equal(chatSends().length, 1);
});

test('another provider takes the chat path even with the preference on', async () => {
  const terminal = createTerminal();
  const { view, chatSends } = renderComposer({ provider: 'codex', newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, 'hello codex');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  assert.equal(requestsTo('/api/providers/sessions/terminal').length, 0);
  assert.equal(requestsTo('/api/providers/sessions').length, 1);
  assert.equal(chatSends().length, 1);
});

test('/btw in a new Claude chat goes to side questions, never into a new terminal session', async () => {
  const terminal = createTerminal();
  const { view, established, chatSends } = renderComposer({ newSessionTerminal: terminal.newSessionTerminal });

  await typeAndSubmit(view, '/btw che ore sono?');
  await act(async () => { terminal.attach(); });
  await flushEnter();

  assert.equal(requestsTo('/api/providers/sessions/terminal').length, 0);
  assert.equal(requestsTo('/api/providers/sessions').length, 0);
  assert.deepEqual(established, []);
  assert.deepEqual(terminal.written, []);
  assert.equal(chatSends().length, 0);
});
