import assert from 'node:assert/strict';

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { useTerminalAttention } from '@/modules/chat/hooks/useTerminalAttention';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import TerminalAttentionNotice from '@/modules/chat/composer/TerminalAttentionNotice';
import PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type { PendingPermissionRequest, PermissionMode, Project, ProjectSession, ServerEvent } from '@/shared/types';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';

/**
 * Split view with the terminal hidden: Claude Code's hooks report through the
 * server what the terminal is waiting for. The chat shows a notice for the
 * open session, and a permission card whose answer goes back to the hook
 * (allow, deny, or "answer in the terminal", which leaves the decision there).
 */

beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
  resetChatDrafts();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetChatDrafts();
});

const renderHandlers = (initialPending: PendingPermissionRequest[] = []) => {
  let listener: ((event: ServerEvent) => void) | null = null;
  let pending: PendingPermissionRequest[] = initialPending;
  const attentions: unknown[] = [];
  const appended: unknown[] = [];
  const processing: string[] = [];

  renderHook(() => useChatRealtimeHandlers({
    isActive: true,
    subscribe: (fn) => {
      listener = fn;
      return () => { listener = null; };
    },
    provider: 'claude',
    selectedSession: { id: 'viewed-session' } as ProjectSession,
    currentSessionId: 'viewed-session',
    setTokenBudget: () => {},
    pendingPermissionRequests: initialPending,
    setPendingPermissionRequests: (next) => {
      pending = typeof next === 'function' ? next(pending) : next;
    },
    streamTimerRef: { current: null },
    lastSeqRef: { current: new Map() },
    statusCheckSentAtRef: { current: new Map() },
    onSessionProcessing: (sid) => { processing.push(String(sid)); },
    onSessionIdle: () => {},
    requestLatestMessages: async () => {},
    sessionStore: { appendRealtime: (_sid: string, msg: unknown) => { appended.push(msg); } } as unknown as SessionStore,
    onTerminalAttention: (attention) => { attentions.push(attention); },
  }));

  const dispatch = (event: Record<string, unknown>) => act(() => { listener?.(event as ServerEvent); });
  return { dispatch, getPending: () => pending, attentions, appended, processing };
};

const hookRequest = (requestId: string, sessionId = 'viewed-session') => ({
  kind: 'permission_request',
  sessionId,
  requestId,
  toolName: 'Bash',
  input: { command: 'rm -rf build' },
  context: { source: 'terminal-hook' },
});

test('terminal_attention for the open session is reported, for another session it is not, and it is no transcript row', () => {
  const { dispatch, attentions, appended } = renderHandlers();

  dispatch({ kind: 'terminal_attention', sessionId: 'other-session', notificationType: 'permission_prompt', message: 'x', timestamp: 1 });
  dispatch({ kind: 'terminal_attention', sessionId: 'viewed-session', notificationType: 'idle_prompt', message: 'Claude is waiting', timestamp: 2 });

  assert.deepEqual(attentions, [
    { sessionId: 'viewed-session', notificationType: 'idle_prompt', message: 'Claude is waiting', timestamp: 2 },
  ]);
  assert.deepEqual(appended, []);
});

test('a hook permission request is shown and does not mark the session as a running chat turn', () => {
  const { dispatch, getPending, processing } = renderHandlers();

  dispatch(hookRequest('hook_1'));

  assert.equal(getPending().length, 1);
  assert.deepEqual(getPending()[0].context, { source: 'terminal-hook' });
  assert.deepEqual(processing, [], 'the composer must stay usable in terminal mode');
});

test('a chat.subscribe ack does not drop hook requests it does not know about', () => {
  const { dispatch, getPending } = renderHandlers();

  dispatch(hookRequest('hook_1'));
  dispatch({ kind: 'chat_subscribed', sessionId: 'viewed-session', isProcessing: false, pendingPermissions: [] });

  assert.deepEqual(getPending().map((request) => request.requestId), ['hook_1']);
});

const storedHookRequest = (requestId: string, sessionId: string): PendingPermissionRequest => ({
  requestId,
  toolName: 'Bash',
  input: { command: 'rm -rf build' },
  context: { source: 'terminal-hook' },
  sessionId,
});

test('a chat.subscribe ack keeps only the hook requests of the viewed session', () => {
  const { dispatch, getPending } = renderHandlers([
    storedHookRequest('hook_mine', 'viewed-session'),
    storedHookRequest('hook_other', 'other-session'),
  ]);

  dispatch({ kind: 'chat_subscribed', sessionId: 'viewed-session', isProcessing: false, pendingPermissions: [] });

  assert.deepEqual(getPending().map((request) => request.requestId), ['hook_mine']);
});

test('a complete event keeps only the hook requests of the viewed session', () => {
  const { dispatch, getPending } = renderHandlers([
    storedHookRequest('hook_mine', 'viewed-session'),
    storedHookRequest('hook_other', 'other-session'),
  ]);

  dispatch({ kind: 'complete', sessionId: 'viewed-session' });

  assert.deepEqual(getPending().map((request) => request.requestId), ['hook_mine']);
});

test('after a reconnect, a question answered elsewhere meanwhile goes and an open one stays', () => {
  const { dispatch, getPending, appended } = renderHandlers([
    storedHookRequest('hook_answered', 'viewed-session'),
    storedHookRequest('hook_open', 'viewed-session'),
    { requestId: 'req-run', toolName: 'Bash', input: {}, sessionId: 'viewed-session' },
  ]);

  dispatch({ kind: 'open_permissions', sessionId: 'other-session', requestIds: [] });
  assert.equal(getPending().length, 3);
  dispatch({ kind: 'open_permissions', sessionId: 'viewed-session', requestIds: ['hook_open'] });

  assert.deepEqual(getPending().map((request) => request.requestId), ['hook_open', 'req-run']);
  assert.deepEqual(appended, []);
});

test('permission_resolved and permission_cancelled remove a hook request', () => {
  const { dispatch, getPending } = renderHandlers();

  dispatch(hookRequest('hook_1'));
  dispatch(hookRequest('hook_2'));
  dispatch({ kind: 'permission_resolved', sessionId: 'viewed-session', requestId: 'hook_1' });
  dispatch({ kind: 'permission_cancelled', sessionId: 'viewed-session', requestId: 'hook_2' });

  assert.deepEqual(getPending(), []);
});

test('the attention notice keeps only the open session and clears on a new external update or a session switch', () => {
  const view = renderHook(
    ({ sessionId, update }: { sessionId: string | null; update: number }) =>
      useTerminalAttention({ sessionId, externalMessageUpdate: update }),
    { initialProps: { sessionId: 'viewed-session', update: 1 } },
  );

  act(() => view.result.current.report({ sessionId: 'other-session', notificationType: 'permission_prompt', message: '' }));
  assert.equal(view.result.current.attention, null);

  act(() => view.result.current.report({ sessionId: 'viewed-session', notificationType: 'permission_prompt', message: '' }));
  assert.equal((view.result.current.attention as { notificationType?: string } | null)?.notificationType, 'permission_prompt');

  view.rerender({ sessionId: 'viewed-session', update: 2 });
  assert.equal(view.result.current.attention, null, 'the terminal wrote to the transcript: the notice is stale');

  act(() => view.result.current.report({ sessionId: 'viewed-session', notificationType: 'idle_prompt', message: '' }));
  view.rerender({ sessionId: 'another', update: 2 });
  assert.equal(view.result.current.attention, null);
});

test('the notice says the terminal waits, whatever the notification type, and "Open terminal" opens it and dismisses', () => {
  const onShowShell = vi.fn();
  const onDismiss = vi.fn();
  const { rerender } = render(
    <TerminalAttentionNotice
      attention={{ sessionId: 's', notificationType: 'permission_prompt', message: 'raw' }}
      onShowShell={onShowShell}
      onDismiss={onDismiss}
    />,
  );
  screen.getByText('The terminal is waiting for input');

  rerender(
    <TerminalAttentionNotice
      attention={{ sessionId: 's', notificationType: 'idle_prompt', message: 'raw' }}
      onShowShell={onShowShell}
      onDismiss={onDismiss}
    />,
  );
  screen.getByText('The terminal is waiting for input');

  rerender(
    <TerminalAttentionNotice
      attention={{ sessionId: 's', notificationType: 'auth_success', message: 'Signed in' }}
      onShowShell={onShowShell}
      onDismiss={onDismiss}
    />,
  );
  screen.getByText('The terminal is waiting for input');

  fireEvent.click(screen.getByRole('button', { name: 'Open terminal' }));
  assert.equal(onShowShell.mock.calls.length, 1);
  assert.equal(onDismiss.mock.calls.length, 1);
});

test('the Italian notice texts', async () => {
  await i18n.changeLanguage('it');
  render(
    <TerminalAttentionNotice
      attention={{ sessionId: 's', notificationType: 'permission_prompt', message: '' }}
      onDismiss={() => {}}
    />,
  );
  screen.getByText('Il terminale aspetta un input');
  screen.getByRole('button', { name: 'Apri terminale' });
});

const renderBanner = (request: PendingPermissionRequest) => {
  const decisions: Array<{ ids: string | string[]; decision: Record<string, unknown> }> = [];
  const onShowShell = vi.fn();
  render(
    <PermissionRequestsBanner
      pendingPermissionRequests={[request]}
      handlePermissionDecision={(ids, decision) => decisions.push({ ids, decision })}
      handleGrantToolPermission={() => ({ success: true })}
      onShowShell={onShowShell}
    />,
  );
  return { decisions, onShowShell };
};

const HOOK_REQUEST: PendingPermissionRequest = {
  requestId: 'hook_1',
  toolName: 'Bash',
  input: { command: 'rm -rf build' },
  context: { source: 'terminal-hook' },
  sessionId: 'viewed-session',
};

test('a hook request card offers Allow, Deny and Answer in terminal, and no Allow & remember', () => {
  renderBanner(HOOK_REQUEST);

  screen.getByText('Claude wants to use Bash');
  screen.getByRole('button', { name: 'Allow' });
  screen.getByRole('button', { name: 'Deny' });
  screen.getByRole('button', { name: 'Answer in terminal' });
  assert.equal(screen.queryByRole('button', { name: /remember/i }), null);
  assert.equal(screen.queryByRole('button', { name: 'Allow once' }), null);
});

test('Allow and Deny answer the hook request', () => {
  const { decisions } = renderBanner(HOOK_REQUEST);

  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  fireEvent.click(screen.getByRole('button', { name: 'Deny' }));

  assert.deepEqual(decisions.map((entry) => [entry.ids, entry.decision.allow]), [['hook_1', true], ['hook_1', false]]);
});

test('Answer in terminal defers the decision and shows the terminal', () => {
  const { decisions, onShowShell } = renderBanner(HOOK_REQUEST);

  fireEvent.click(screen.getByRole('button', { name: 'Answer in terminal' }));

  assert.deepEqual(decisions, [{ ids: 'hook_1', decision: { deferToTerminal: true } }]);
  assert.equal(onShowShell.mock.calls.length, 1);
});

test('the Italian card texts', async () => {
  await i18n.changeLanguage('it');
  renderBanner(HOOK_REQUEST);
  screen.getByText('Claude chiede di usare Bash');
  screen.getByRole('button', { name: 'Consenti' });
  screen.getByRole('button', { name: 'Nega' });
  screen.getByRole('button', { name: 'Rispondi nel terminale' });
});

test('Allow & remember on a chat request does not answer a hook request with the same rule', () => {
  const decisions: Array<{ ids: string | string[]; decision: Record<string, unknown> }> = [];
  render(
    <PermissionRequestsBanner
      pendingPermissionRequests={[
        { requestId: 'req-1', toolName: 'Bash', input: { command: 'ls' }, sessionId: 'viewed-session' },
        { requestId: 'hook_1', toolName: 'Bash', input: { command: 'ls' }, context: { source: 'terminal-hook' }, sessionId: 'viewed-session' },
      ]}
      handlePermissionDecision={(ids, decision) => decisions.push({ ids, decision })}
      handleGrantToolPermission={() => ({ success: true })}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Allow & remember' }));

  assert.deepEqual(decisions.map((entry) => entry.ids), [['req-1']]);
});

test('a chat permission request keeps its usual card', () => {
  renderBanner({ requestId: 'req-1', toolName: 'Bash', input: { command: 'ls' }, sessionId: 'viewed-session' });
  screen.getByRole('button', { name: 'Allow once' });
  assert.equal(screen.queryByRole('button', { name: 'Answer in terminal' }), null);
});

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };

test('the composer sends chat.permission-response with allow, deny and deferToTerminal', () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('[]', { status: 200 }))));
  const sent: Array<Record<string, unknown>> = [];
  const view = renderHook(() => useChatComposerState({
    selectedProject: PROJECT,
    selectedSession: { id: 'viewed-session' } as ProjectSession,
    currentSessionId: 'viewed-session',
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
    sendMessage: (message) => { sent.push(message as Record<string, unknown>); },
    onSessionEstablished: () => undefined,
    scrollToBottom: () => undefined,
    addMessage: () => undefined,
    setIsUserScrolledUp: () => undefined,
    setPendingPermissionRequests: () => undefined,
  }));

  act(() => {
    view.result.current.handlePermissionDecision('hook_1', { allow: true });
    view.result.current.handlePermissionDecision('hook_2', { allow: false });
    view.result.current.handlePermissionDecision('hook_3', { deferToTerminal: true });
  });

  const responses = sent.filter((message) => message.type === 'chat.permission-response');
  assert.deepEqual(responses.map((message) => [message.requestId, message.allow, message.deferToTerminal]), [
    ['hook_1', true, undefined],
    ['hook_2', false, undefined],
    ['hook_3', false, true],
  ]);
});

test('a hook card for a tool offers "Always allow", which allows and asks to keep the rule', () => {
  const { decisions } = renderBanner(HOOK_REQUEST);

  fireEvent.click(screen.getByRole('button', { name: 'Always allow' }));

  assert.deepEqual(decisions.map((entry) => [entry.ids, entry.decision.allow, entry.decision.alwaysAllow]), [['hook_1', true, true]]);
});

test('the Italian "Consenti sempre" on a hook card', async () => {
  await i18n.changeLanguage('it');
  renderBanner(HOOK_REQUEST);
  screen.getByRole('button', { name: 'Consenti sempre' });
});

test('the composer forwards alwaysAllow with the answer', () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('[]', { status: 200 }))));
  const sent: Array<Record<string, unknown>> = [];
  const view = renderHook(() => useChatComposerState({
    selectedProject: PROJECT,
    selectedSession: { id: 'viewed-session' } as ProjectSession,
    currentSessionId: 'viewed-session',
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
    sendMessage: (message) => { sent.push(message as Record<string, unknown>); },
    onSessionEstablished: () => undefined,
    scrollToBottom: () => undefined,
    addMessage: () => undefined,
    setIsUserScrolledUp: () => undefined,
    setPendingPermissionRequests: () => undefined,
  }));

  act(() => {
    view.result.current.handlePermissionDecision('hook_4', { allow: true, alwaysAllow: true });
    view.result.current.handlePermissionDecision('hook_5', { allow: true });
  });

  const responses = sent.filter((message) => message.type === 'chat.permission-response');
  assert.deepEqual(responses.map((message) => [message.requestId, message.alwaysAllow]), [['hook_4', true], ['hook_5', undefined]]);
});

test('a hook request that expired or was closed without the chat leaves a notice that opens the terminal', () => {
  const { dispatch, getPending, attentions } = renderHandlers();

  dispatch(hookRequest('hook_1'));
  dispatch(hookRequest('hook_2'));
  dispatch({ kind: 'permission_cancelled', sessionId: 'viewed-session', requestId: 'hook_1', reason: 'timeout' });
  dispatch({ kind: 'permission_cancelled', sessionId: 'viewed-session', requestId: 'hook_2', reason: 'cancelled' });
  // A chat run's own cancellation carries no reason: no notice.
  dispatch({ kind: 'permission_cancelled', sessionId: 'viewed-session', requestId: 'perm_1' });
  // Another session's request: not this chat's notice.
  dispatch({ kind: 'permission_cancelled', sessionId: 'other-session', requestId: 'hook_9', reason: 'timeout' });

  assert.deepEqual(getPending(), []);
  assert.deepEqual(
    attentions.map((attention) => (attention as { notificationType: string }).notificationType),
    ['permission_expired', 'permission_cancelled'],
  );
});

test('the notice for an expired or closed question, in English and Italian', async () => {
  const { rerender } = render(
    <TerminalAttentionNotice attention={{ sessionId: 's', notificationType: 'permission_expired', message: '' }} onDismiss={() => {}} />,
  );
  screen.getByText('Question expired: answer in the terminal');
  rerender(
    <TerminalAttentionNotice attention={{ sessionId: 's', notificationType: 'permission_cancelled', message: '' }} onDismiss={() => {}} />,
  );
  screen.getByText('The question was closed without an answer from the chat');

  await act(async () => { await i18n.changeLanguage('it'); });
  rerender(
    <TerminalAttentionNotice attention={{ sessionId: 's', notificationType: 'permission_expired', message: '' }} onDismiss={() => {}} />,
  );
  screen.getByText('Domanda scaduta: rispondi nel terminale');
  rerender(
    <TerminalAttentionNotice attention={{ sessionId: 's', notificationType: 'permission_cancelled', message: '' }} onDismiss={() => {}} />,
  );
  screen.getByText('La domanda è stata chiusa senza una risposta dalla chat');
  screen.getByRole('button', { name: 'Apri terminale' });
});
