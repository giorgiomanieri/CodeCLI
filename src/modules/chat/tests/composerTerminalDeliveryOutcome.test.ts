import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type {
  ChatTerminalInput,
  PermissionMode,
  Project,
  ProjectSession,
  ShellInputBridge,
  TerminalDeliveryOutcome,
} from '@/shared/types';

/**
 * How the composer reads the terminal's answer to each write:
 * - the TUI shows a selection dialog the chat has no card for ('tui-dialog'): nothing is typed,
 *   the draft stays and the chat says the terminal asks for a choice;
 * - no answer in time from the same live terminal ('unknown'): the message may be in the prompt
 *   already, so it is never typed a second time; the draft stays with "check the terminal";
 * - a definite refusal (the terminal ended, 'refused'): the session is resumed and the message
 *   typed again once, as before.
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION = { id: 'session-1' } as ProjectSession;

type OutcomeBridge = ShellInputBridge & { calls: string[]; ensureReadyCalls: number };

const createOutcomeBridge = (outcomes: TerminalDeliveryOutcome[]): OutcomeBridge => {
  const bridge: OutcomeBridge = {
    calls: [],
    ensureReadyCalls: 0,
    attach: () => () => undefined,
    setResumeHandler: () => () => undefined,
    send: () => true,
    isReady: () => true,
    subscribe: () => () => undefined,
    ensureReady: () => {
      bridge.ensureReadyCalls += 1;
      return Promise.resolve(true);
    },
    deliverWithOutcome: async (data: string) => {
      bridge.calls.push(data);
      return outcomes.shift() ?? 'refused';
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

const typeAndSubmit = async (view: ReturnType<typeof renderComposer>['view'], value: string) => {
  await act(async () => { view.result.current.setInput(value); });
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
};

beforeEach(() => {
  resetChatDrafts();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetChatDrafts();
});

test('a dialog in the TUI keeps the draft, types nothing more and says the terminal asks for a choice', async () => {
  const bridge = createOutcomeBridge(['tui-dialog']);
  const { view, messages } = renderComposer({ bridge, enabled: true });

  await typeAndSubmit(view, 'sei bloccato?');

  assert.equal(bridge.calls.length, 1, 'no Enter after the refused text');
  assert.equal(bridge.ensureReadyCalls, 0, 'the terminal is alive: no resume');
  assert.equal(view.result.current.input, 'sei bloccato?');
  assert.equal(view.result.current.terminalNotice, 'tui-dialog');
  assert.deepEqual(messages.filter((message) => message.type === 'error'), []);

  await act(async () => { view.result.current.dismissTerminalNotice(); });
  assert.equal(view.result.current.terminalNotice, null);
});

test('an Enter with no answer in time from the same terminal is never followed by the text again', async () => {
  const bridge = createOutcomeBridge(['delivered', 'unknown']);
  const { view } = renderComposer({ bridge, enabled: true });

  await typeAndSubmit(view, 'ciao');

  assert.deepEqual(bridge.calls.map((call) => (call === '\r' ? 'enter' : 'text')), ['text', 'enter']);
  assert.equal(bridge.ensureReadyCalls, 0);
  assert.equal(view.result.current.input, 'ciao', 'the draft stays');
  assert.equal(view.result.current.terminalNotice, 'delivery-unknown');
});

test('a text with no answer in time is not typed again either', async () => {
  const bridge = createOutcomeBridge(['unknown']);
  const { view } = renderComposer({ bridge, enabled: true });

  await typeAndSubmit(view, 'ciao');

  assert.equal(bridge.calls.length, 1);
  assert.equal(bridge.ensureReadyCalls, 0);
  assert.equal(view.result.current.terminalNotice, 'delivery-unknown');
});

test('an Enter refused because the terminal ended resumes and types the whole message again once', async () => {
  const bridge = createOutcomeBridge(['delivered', 'refused', 'delivered', 'delivered']);
  const { view } = renderComposer({ bridge, enabled: true });

  await typeAndSubmit(view, 'ciao');

  assert.deepEqual(bridge.calls.map((call) => (call === '\r' ? 'enter' : 'text')), ['text', 'enter', 'text', 'enter']);
  assert.equal(bridge.ensureReadyCalls, 1);
  assert.equal(view.result.current.input, '');
  assert.equal(view.result.current.terminalNotice, null);
});

test('the notice texts exist in Italian and English', async () => {
  const { i18n } = await import('@/modules/i18n');
  for (const language of ['it', 'en']) {
    await i18n.changeLanguage(language);
    for (const key of ['terminalNotice.tuiDialog', 'terminalNotice.deliveryUnknown']) {
      const text = i18n.t(key, { ns: 'chat' });
      assert.notEqual(text, key, `${language}: ${key}`);
    }
  }
  await i18n.changeLanguage('it');
  assert.match(i18n.t('terminalNotice.tuiDialog', { ns: 'chat' }), /Il terminale chiede una scelta/);
  assert.match(i18n.t('terminalNotice.deliveryUnknown', { ns: 'chat' }), /Non è certo che il messaggio sia arrivato: controlla il terminale/);
});
