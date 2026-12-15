import assert from 'node:assert/strict';

import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { sideQuestionStore } from '@/modules/chat/hooks/useSideQuestions';
import SideQuestionsPanel from '@/modules/chat/side-questions/SideQuestionsPanel';
import { resolveSideQuestionsPanel, useSideQuestionThreads } from '@/modules/chat/side-questions/useSideQuestionThreads';
import { withoutSideQuestionRows } from '@/modules/chat/utils/sideQuestions';
import { resetChatDrafts } from '@/shared/chatDrafts';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type {
  ChatMessage,
  ChatTerminalInput,
  PermissionMode,
  Project,
  ProjectSession,
  ShellInputBridge,
  SideQuestion,
} from '@/shared/types';

/**
 * The side questions panel: every `/btw` of the open session is a thread
 * beside the chat that can be continued, even in split view (where every
 * other slash command goes to the terminal). On mobile there is no panel and
 * the asides stay in the transcript as before.
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION_ID = 'session-1';
const OTHER_SESSION_ID = 'session-2';
const SESSION = { id: SESSION_ID } as ProjectSession;
const CREATED_AT = '2026-12-14T10:00:00.000Z';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Frame = { type: string; [key: string]: unknown };

const createFakeBridge = (): ShellInputBridge & { written: string[] } => {
  const written: string[] = [];
  return {
    written,
    attach: () => () => undefined,
    send: (data) => { written.push(data); return true; },
    isReady: () => true,
    subscribe: () => () => undefined,
    setResumeHandler: () => () => undefined,
    ensureReady: () => Promise.resolve(true),
  };
};

const renderComposer = (terminalInput: ChatTerminalInput | null = null) => {
  const sent: Frame[] = [];
  const messages: Array<{ type: string; content: unknown }> = [];
  const view = renderHook(() =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: SESSION,
      currentSessionId: SESSION_ID,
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
      supportsSideQuestions: true,
      terminalInput,
      sendMessage: (message) => { sent.push(message as Frame); },
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message as { type: string; content: unknown }); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }));
  return { view, sent, messages };
};

const submit = async (view: ReturnType<typeof renderComposer>['view'], text: string) => {
  await act(async () => { view.result.current.setInput(text); });
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
};

const row = (overrides: Partial<SideQuestion> & { id: string }): SideQuestion => ({
  sessionId: SESSION_ID,
  threadId: overrides.id,
  question: 'what does this do?',
  answer: 'It answers.',
  status: 'done',
  error: null,
  model: 'claude-opus-5',
  createdAt: CREATED_AT,
  finishedAt: CREATED_AT,
  ...overrides,
});

/** Puts a row in the store the way the server's `started`/`done` events do. */
const seed = (item: SideQuestion) => {
  act(() => {
    sideQuestionStore.applyEvent({
      kind: 'side_question',
      sessionId: item.sessionId,
      sideQuestionId: item.id,
      threadId: item.threadId,
      phase: item.status === 'running' ? 'started' : 'done',
      sideQuestion: item,
      timestamp: CREATED_AT,
    });
  });
};

const clearStore = () => {
  for (const sessionId of [SESSION_ID, OTHER_SESSION_ID]) {
    for (const item of sideQuestionStore.forSession(sessionId)) {
      sideQuestionStore.remove(sessionId, item.id);
    }
  }
};

const renderPanel = (sessionId: string, sendMessage: (message: unknown) => void = () => undefined) =>
  render(
    <UiPreferencesProvider>
      <SideQuestionsPanel sessionId={sessionId} sendMessage={sendMessage} isConnected onClose={() => undefined} />
    </UiPreferencesProvider>,
  );

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(() => Promise.resolve(jsonResponse([])));
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  resetChatDrafts();
  clearStore();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetChatDrafts();
  clearStore();
});

test('a /btw creates a thread and asks the panel to open', async () => {
  const opened: string[] = [];
  const unsubscribe = sideQuestionStore.onThreadStarted((sessionId) => { opened.push(sessionId); });
  try {
    const { view, sent } = renderComposer();
    await submit(view, '/btw what does this flag do?');

    const frames = sent.filter((frame) => frame.type === 'chat.side_question');
    assert.equal(frames.length, 1);
    assert.equal(frames[0].question, 'what does this flag do?');
    assert.equal(frames[0].threadId, undefined, 'a new thread sends no threadId');
    assert.deepEqual(opened, [SESSION_ID]);

    const threads = renderHook(() => useSideQuestionThreads(SESSION_ID)).result.current;
    assert.equal(threads.length, 1);
    assert.equal(threads[0].questions[0].question, 'what does this flag do?');
  } finally {
    unsubscribe();
  }
});

test('in split view /btw goes to the side questions panel and never into the terminal', async () => {
  const bridge = createFakeBridge();
  const { view, sent } = renderComposer({ bridge, enabled: true });
  await submit(view, '/btw che ore sono?');

  assert.deepEqual(bridge.written, [], 'nothing is typed into the terminal');
  assert.equal(sent.filter((frame) => frame.type === 'chat.side_question').length, 1);
  assert.equal(sideQuestionStore.forSession(SESSION_ID).length, 1);
});

test('an empty /btw makes no thread and opens nothing', async () => {
  const opened: string[] = [];
  const unsubscribe = sideQuestionStore.onThreadStarted((sessionId) => { opened.push(sessionId); });
  try {
    const bridge = createFakeBridge();
    const { view, sent } = renderComposer({ bridge, enabled: true });
    await submit(view, '/btw   ');

    assert.deepEqual(sent, []);
    assert.deepEqual(bridge.written, []);
    assert.deepEqual(opened, []);
    assert.equal(sideQuestionStore.forSession(SESSION_ID).length, 0);
  } finally {
    unsubscribe();
  }
});

test('writing in a thread\'s composer sends chat.side_question with the threadId', async () => {
  seed(row({ id: 'sq-1', question: 'first?', answer: 'First answer.' }));
  const sent: Frame[] = [];
  renderPanel(SESSION_ID, (message) => { sent.push(message as Frame); });

  const input = screen.getByRole('textbox', { name: 'Continue this side question' });
  fireEvent.change(input, { target: { value: 'and then?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'chat.side_question');
  assert.equal(sent[0].sessionId, SESSION_ID);
  assert.equal(sent[0].threadId, 'sq-1');
  assert.equal(sent[0].question, 'and then?');
  const questions = sideQuestionStore.forSession(SESSION_ID);
  assert.equal(questions.length, 2);
  assert.ok(questions.every((item) => item.threadId === 'sq-1'), 'the new question joins the thread');
});

test('a thread\'s composer is disabled while its last question is still answering', async () => {
  seed(row({ id: 'sq-1', status: 'running', answer: '', finishedAt: null }));
  renderPanel(SESSION_ID);

  const input = screen.getByRole('textbox', { name: 'Continue this side question' }) as HTMLTextAreaElement;
  assert.equal(input.disabled, true);
  assert.equal((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled, true);

  seed(row({ id: 'sq-1', status: 'done', answer: 'Done now.' }));
  await waitFor(() => { assert.equal(input.disabled, false); });
});

test('the panel shows only the open session\'s threads', () => {
  seed(row({ id: 'sq-a', question: 'alpha question?' }));
  seed(row({ id: 'sq-b', sessionId: OTHER_SESSION_ID, question: 'beta question?' }));

  const view = renderPanel(SESSION_ID);
  assert.ok(screen.queryAllByText('alpha question?').length > 0);
  assert.equal(screen.queryAllByText('beta question?').length, 0);

  view.rerender(
    <UiPreferencesProvider>
      <SideQuestionsPanel sessionId={OTHER_SESSION_ID} sendMessage={() => undefined} isConnected onClose={() => undefined} />
    </UiPreferencesProvider>,
  );
  assert.equal(screen.queryAllByText('alpha question?').length, 0);
  assert.ok(screen.queryAllByText('beta question?').length > 0);
});

test('closing a thread dismisses every question in it', async () => {
  seed(row({ id: 'sq-1', question: 'first?' }));
  seed(row({ id: 'sq-2', threadId: 'sq-1', question: 'second?', createdAt: '2026-12-14T10:01:00.000Z' }));
  renderPanel(SESSION_ID);

  fireEvent.click(screen.getByRole('button', { name: 'Close thread' }));

  await waitFor(() => { assert.equal(sideQuestionStore.forSession(SESSION_ID).length, 0); });
  const urls = fetchMock.mock.calls.map(([url]) => String(url));
  assert.ok(urls.some((url) => url.endsWith('/side-questions/sq-1')));
  assert.ok(urls.some((url) => url.endsWith('/side-questions/sq-2')));
});

test('a thread the server no longer holds says so and cannot be continued', async () => {
  seed(row({ id: 'sq-1', question: 'first?' }));
  const sent: Frame[] = [];
  renderPanel(SESSION_ID, (message) => { sent.push(message as Frame); });

  fireEvent.change(screen.getByRole('textbox', { name: 'Continue this side question' }), { target: { value: 'still there?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  act(() => {
    sideQuestionStore.applyEvent({
      kind: 'side_question',
      sessionId: SESSION_ID,
      sideQuestionId: String(sent[0].sideQuestionId),
      threadId: 'sq-1',
      phase: 'error',
      error: 'This thread is no longer available',
      timestamp: CREATED_AT,
    });
  });

  await waitFor(() => { assert.ok(screen.queryAllByText(/no longer available/i).length > 0); });
  const input = screen.getByRole('textbox', { name: 'Continue this side question' }) as HTMLTextAreaElement;
  assert.equal(input.disabled, true);
});

test('on mobile there is no panel and the asides stay in the transcript', () => {
  assert.deepEqual(
    resolveSideQuestionsPanel({ isMobile: true, isChatVisible: true, isOpen: true, threadCount: 2 }),
    { inPanel: false, visible: false },
  );
  assert.deepEqual(
    resolveSideQuestionsPanel({ isMobile: false, isChatVisible: true, isOpen: true, threadCount: 2 }),
    { inPanel: true, visible: true },
  );
  assert.deepEqual(
    resolveSideQuestionsPanel({ isMobile: false, isChatVisible: true, isOpen: false, threadCount: 2 }),
    { inPanel: true, visible: false },
  );

  const messages: ChatMessage[] = [
    { type: 'user', content: 'main turn', timestamp: CREATED_AT },
    { type: 'user', content: 'aside', timestamp: CREATED_AT, sideQuestion: { sideQuestionId: 'sq-1', sessionId: SESSION_ID, status: 'done' } },
  ];
  assert.equal(withoutSideQuestionRows(messages, false).length, 2, 'mobile keeps the aside rows');
  assert.deepEqual(withoutSideQuestionRows(messages, true).map((message) => message.content), ['main turn']);
});

test('an empty side chat opens on request, on mobile too, and its first question starts a thread', () => {
  assert.equal(resolveSideQuestionsPanel({ isMobile: true, isChatVisible: true, isOpen: false, threadCount: 0, isRequested: true }).visible, true);
  assert.equal(resolveSideQuestionsPanel({ isMobile: false, isChatVisible: true, isOpen: true, threadCount: 0 }).visible, false);

  const frames: Frame[] = [];
  render(
    <UiPreferencesProvider>
      <SideQuestionsPanel
        sessionId="session-empty"
        sendMessage={(message) => { frames.push(message as Frame); }}
        isConnected
        model="claude-opus-5-5"
        onClose={() => undefined}
      />
    </UiPreferencesProvider>,
  );
  const field = screen.getAllByRole('textbox')[0];
  fireEvent.change(field, { target: { value: 'what is left?' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  assert.equal(frames.length, 1);
  assert.equal(frames[0].question, 'what is left?');
  assert.equal(frames[0].threadId, undefined);
  assert.deepEqual(frames[0].options, { model: 'claude-opus-5-5' });
});
