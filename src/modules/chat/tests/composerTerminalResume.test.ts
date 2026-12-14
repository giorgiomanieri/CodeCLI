import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type { ChatTerminalInput, PermissionMode, Project, ProjectSession, ShellInputBridge } from '@/shared/types';

/**
 * Writing in a session whose terminal is gone (30 minutes idle, server
 * restart, closed socket) resumes it instead of refusing: the composer asks
 * the bridge to reconnect (`claude --resume`), shows that it is resuming, and
 * writes the message once. If the resume fails the draft stays in the composer.
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION = { id: 'session-1' } as ProjectSession;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type FakeBridge = ShellInputBridge & { written: string[]; ensureReadyCalls: number; finishResume: (ok: boolean) => void };

/** A bridge that is not ready until `finishResume(true)`; `startReady` makes it ready from the start. */
const createFakeBridge = (startReady: boolean): FakeBridge => {
  let ready = startReady;
  let resolveResume: ((ok: boolean) => void) | null = null;
  const bridge: FakeBridge = {
    written: [],
    ensureReadyCalls: 0,
    attach: () => () => undefined,
    setResumeHandler: () => () => undefined,
    send: (data) => {
      if (!ready) return false;
      bridge.written.push(data);
      return true;
    },
    isReady: () => ready,
    subscribe: () => () => undefined,
    ensureReady: () => {
      bridge.ensureReadyCalls += 1;
      if (ready) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => { resolveResume = resolve; });
    },
    finishResume: (ok) => {
      ready = ok;
      resolveResume?.(ok);
    },
  };
  return bridge;
};

const renderComposer = (terminalInput: ChatTerminalInput) => {
  const messages: Array<{ type: string; content: unknown }> = [];
  const view = renderHook(() =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: SESSION,
      currentSessionId: SESSION.id,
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
      supportsSideQuestions: false,
      terminalInput,
      sendMessage: () => undefined,
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message as { type: string; content: unknown }); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }));
  return { view, messages };
};

const type = async (view: ReturnType<typeof renderComposer>['view'], value: string) => {
  await act(async () => { view.result.current.setInput(value); });
};

const submit = async (view: ReturnType<typeof renderComposer>['view']) => {
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
};

beforeEach(() => {
  resetChatDrafts();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse([])));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetChatDrafts();
});

test('readyBridgeSendsImmediately', async () => {
  const bridge = createFakeBridge(true);
  const { view } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  await submit(view);

  assert.equal(bridge.ensureReadyCalls, 0);
  assert.equal(view.result.current.resuming, false);
  // The text, then its Enter, before the submit counts as done.
  assert.equal(bridge.written.length, 2);
  assert.match(bridge.written[0], /ciao/);
  assert.equal(bridge.written[1], '\r');
});

test('sendOnClosedPtyResumesThenSendsOnce', async () => {
  const bridge = createFakeBridge(false);
  const { view } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    pending = view.result.current.handleSubmit({ preventDefault: () => undefined } as never) as Promise<void>;
    await Promise.resolve();
    // A second submit while resuming must not queue a second write.
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
  await act(async () => { bridge.finishResume(true); await pending; });
  await waitFor(() => assert.equal(bridge.written.filter((chunk) => chunk === '\r').length, 1));

  assert.equal(bridge.ensureReadyCalls, 1);
  assert.equal(bridge.written.filter((chunk) => chunk.includes('ciao')).length, 1);
  assert.equal(bridge.written.filter((chunk) => chunk === '\r').length, 1);
  assert.equal(view.result.current.resuming, false);
  assert.equal(view.result.current.input, '');
});

test('showsResumingWhileWaiting', async () => {
  const bridge = createFakeBridge(false);
  const { view } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    pending = view.result.current.handleSubmit({ preventDefault: () => undefined } as never) as Promise<void>;
    await Promise.resolve();
  });
  assert.equal(view.result.current.resuming, true);

  await act(async () => { bridge.finishResume(true); await pending; });
  assert.equal(view.result.current.resuming, false);
});

test('keepsDraftWhenEnsureReadyRejects', async () => {
  const bridge = createFakeBridge(false);
  bridge.ensureReady = () => Promise.reject(new Error('socket exploded'));
  const { view } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  await submit(view);

  assert.equal(view.result.current.input, 'ciao');
  assert.equal(view.result.current.resuming, false);
  assert.equal(view.result.current.resumeFailed, true);
  assert.deepEqual(bridge.written, []);
});

test('keepsDraftWhenResumeFails', async () => {
  const bridge = createFakeBridge(false);
  const { view } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    pending = view.result.current.handleSubmit({ preventDefault: () => undefined } as never) as Promise<void>;
    await Promise.resolve();
  });
  await act(async () => { bridge.finishResume(false); await pending; });

  assert.equal(view.result.current.input, 'ciao');
  assert.equal(view.result.current.resuming, false);
  assert.equal(view.result.current.resumeFailed, true);
  assert.deepEqual(bridge.written, []);
});

/** A ready bridge whose acknowledged writes follow `outcomes` (true: acknowledged, false: refused). */
const createAckBridge = (outcomes: boolean[]) => {
  const bridge = createFakeBridge(true) as FakeBridge & { delivered: string[]; deliverCalls: number };
  bridge.delivered = [];
  bridge.deliverCalls = 0;
  bridge.deliver = async (data: string) => {
    bridge.deliverCalls += 1;
    const ok = outcomes.shift() ?? false;
    if (ok) bridge.delivered.push(data);
    return ok;
  };
  bridge.ensureReady = () => {
    bridge.ensureReadyCalls += 1;
    return Promise.resolve(true);
  };
  return bridge;
};

test('a write refused because the terminal ended just before (no exit notice yet) resumes and is delivered once', async () => {
  const bridge = createAckBridge([false, true, true]);
  const { view, messages } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  await submit(view);

  assert.equal(bridge.deliverCalls, 3, 'the refused text, the text again, then its Enter');
  assert.deepEqual(bridge.delivered.slice(-1), ['\r'], 'the Enter is an acknowledged write too');
  assert.equal(bridge.ensureReadyCalls, 1, 'the session is resumed before the second try');
  assert.equal(bridge.delivered.filter((chunk) => chunk.includes('ciao')).length, 1);
  assert.equal(view.result.current.input, '');
  assert.deepEqual(messages.filter((message) => message.type === 'error'), []);
});

test('a write still refused after the resume keeps the draft and says so', async () => {
  const bridge = createAckBridge([false, false]);
  const { view, messages } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  await submit(view);

  assert.equal(view.result.current.input, 'ciao', 'the draft is restored, never lost');
  assert.equal(bridge.written.filter((chunk) => chunk === '\r').length, 0, 'no Enter after a refused write');
  const errors = messages.filter((message) => message.type === 'error');
  assert.equal(errors.length, 1);
  assert.match(String(errors[0].content), /not delivered|non è stato consegnato/);
});

test('an Enter that is not acknowledged keeps the draft, as a refused text does', async () => {
  // Text written, Enter refused (the terminal ended right then); after the resume the text is refused too.
  const bridge = createAckBridge([true, false, false]);
  const { view, messages } = renderComposer({ bridge, enabled: true });
  await type(view, 'ciao');

  await submit(view);

  assert.equal(bridge.ensureReadyCalls, 1);
  assert.equal(view.result.current.input, 'ciao');
  assert.equal(messages.filter((message) => message.type === 'error').length, 1);
});

test('a resume still pending in a chat left behind does not block the next chat', async () => {
  const left = createFakeBridge(false);
  const next = createFakeBridge(false);
  const messages: unknown[] = [];
  const view = renderHook(({ session, bridge }: { session: ProjectSession; bridge: FakeBridge }) =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: session,
      currentSessionId: session.id,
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
      supportsSideQuestions: false,
      terminalInput: { bridge, enabled: true },
      sendMessage: () => undefined,
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }), { initialProps: { session: SESSION, bridge: left } });

  await act(async () => { view.result.current.setInput('prima'); });
  await act(async () => {
    void view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
    await Promise.resolve();
  });
  assert.equal(left.ensureReadyCalls, 1, 'the first chat is resuming');

  view.rerender({ session: { id: 'session-2' } as ProjectSession, bridge: next });
  await act(async () => { view.result.current.setInput('seconda'); });
  await act(async () => {
    void view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
    await Promise.resolve();
  });
  assert.equal(next.ensureReadyCalls, 1, 'the second chat resumes its own terminal');

  await act(async () => { next.finishResume(true); });
  await waitFor(() => assert.equal(next.written.length, 2));
  assert.match(next.written[0], /seconda/);

  await act(async () => { left.finishResume(false); });
});
