import assert from 'node:assert/strict';

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import { KEEP_PLANNING_MESSAGE } from '@/modules/chat/tools/InteractiveRenderers/PlanApprovalPanel';
import { playSessionNotification } from '@/shared/spokenSessionNames';
import type * as SpokenSessionNames from '@/shared/spokenSessionNames';
import type { PendingPermissionRequest, ProjectSession, ServerEvent } from '@/shared/types';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';

/**
 * The terminal's AskUserQuestion and ExitPlanMode reach the chat through
 * Claude Code's PermissionRequest hook. The chat answers them with cards: the
 * question card sends the answers as the tool's new input, the plan card
 * approves (with the plan as input, which Claude Code needs) or asks to keep
 * planning with the user's text.
 */

vi.mock('@/shared/spokenSessionNames', async (importOriginal) => ({
  ...(await importOriginal<typeof SpokenSessionNames>()),
  playSessionNotification: vi.fn(async () => undefined),
}));

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.mocked(playSessionNotification).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type Decision = { ids: string | string[]; decision: Record<string, unknown> };

const renderBanner = (request: PendingPermissionRequest) => {
  const decisions: Decision[] = [];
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

const optionButton = (label: string) => {
  const button = screen.getByText(label).closest('button');
  assert.ok(button, `no option button for ${label}`);
  return button;
};

const QUESTION_INPUT = {
  questions: [{
    question: 'Qual è il tuo colore preferito?',
    header: 'Colore',
    options: [{ label: 'Rosso', description: 'caldo' }, { label: 'Verde', description: 'fresco' }],
    multiSelect: false,
  }],
};

const hookQuestion: PendingPermissionRequest = {
  requestId: 'hook_q',
  toolName: 'AskUserQuestion',
  input: QUESTION_INPUT,
  context: { source: 'terminal-hook' },
  sessionId: 'viewed-session',
};

test('askUserQuestionCardSendsAnswers: a terminal question gets the question card, its answer is the new input', () => {
  const { decisions } = renderBanner(hookQuestion);

  screen.getByText('Qual è il tuo colore preferito?');
  fireEvent.click(optionButton('Verde'));
  fireEvent.click(screen.getByRole('button', { name: /Submit/ }));

  assert.deepEqual(decisions, [{
    ids: 'hook_q',
    decision: { allow: true, updatedInput: { ...QUESTION_INPUT, answers: { 'Qual è il tuo colore preferito?': 'Verde' } } },
  }]);
});

test('askUserQuestionCardSendsAnswers: several picks are joined with ", " and Other sends the typed text', () => {
  const question = {
    question: 'Quali linguaggi?',
    options: [{ label: 'Go', description: '' }, { label: 'Rust', description: '' }],
    multiSelect: true,
  };
  const { decisions } = renderBanner({ ...hookQuestion, input: { questions: [question] } });

  fireEvent.click(optionButton('Go'));
  fireEvent.click(optionButton('Rust'));
  fireEvent.click(screen.getByText('Other...').closest('button')!);
  fireEvent.change(screen.getByPlaceholderText(i18n.t('chat:misc.typeAnswer')), { target: { value: 'Zig' } });
  fireEvent.click(screen.getByRole('button', { name: /Submit/ }));

  assert.deepEqual(decisions[0].decision.updatedInput, { questions: [question], answers: { 'Quali linguaggi?': 'Go, Rust, Zig' } });
});

test('a terminal question can still be left to the terminal', () => {
  const { decisions, onShowShell } = renderBanner(hookQuestion);

  fireEvent.click(screen.getByRole('button', { name: 'Answer in terminal' }));

  assert.deepEqual(decisions, [{ ids: 'hook_q', decision: { deferToTerminal: true } }]);
  assert.equal(onShowShell.mock.calls.length, 1);
});

const PLAN_INPUT = { plan: '## Piano\n\n1. Crea **risposta.txt**\n2. Rileggilo', planFilePath: 'C:/plans/p.md' };

const hookPlan: PendingPermissionRequest = {
  requestId: 'hook_plan',
  toolName: 'ExitPlanMode',
  input: PLAN_INPUT,
  context: { source: 'terminal-hook' },
  sessionId: 'viewed-session',
};

test('planCardApproveAndRevise: Approva sends the plan back as the input', async () => {
  await i18n.changeLanguage('it');
  const { decisions } = renderBanner(hookPlan);

  // The plan is rendered as markdown.
  assert.equal(screen.getByText('risposta.txt').tagName, 'STRONG');
  fireEvent.click(screen.getByRole('button', { name: 'Approva' }));

  assert.deepEqual(decisions, [{ ids: 'hook_plan', decision: { allow: true, updatedInput: PLAN_INPUT } }]);
});

test('planCardApproveAndRevise: Continua a pianificare denies with the typed text, or the default one', async () => {
  await i18n.changeLanguage('it');
  const { decisions } = renderBanner(hookPlan);

  fireEvent.click(screen.getByRole('button', { name: 'Continua a pianificare' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Aggiungi i test  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continua a pianificare' }));

  assert.equal(KEEP_PLANNING_MESSAGE, "L'utente vuole continuare a pianificare");
  assert.deepEqual(decisions.map((entry) => entry.decision), [
    { allow: false, message: KEEP_PLANNING_MESSAGE },
    { allow: false, message: 'Aggiungi i test' },
  ]);
});

test('planCardApproveAndRevise: the English card and Answer in terminal', () => {
  const { decisions, onShowShell } = renderBanner(hookPlan);

  screen.getByRole('button', { name: 'Approve' });
  screen.getByRole('button', { name: 'Keep planning' });
  fireEvent.click(screen.getByRole('button', { name: 'Answer in terminal' }));

  assert.deepEqual(decisions, [{ ids: 'hook_plan', decision: { deferToTerminal: true } }]);
  assert.equal(onShowShell.mock.calls.length, 1);
});

test('a plan request of a chat run still gets no card here (PlanDisplay shows it)', () => {
  render(
    <PermissionRequestsBanner
      pendingPermissionRequests={[{ ...hookPlan, requestId: 'perm_1', context: undefined }]}
      handlePermissionDecision={() => undefined}
      handleGrantToolPermission={() => ({ success: true })}
    />,
  );
  assert.equal(screen.queryByRole('button', { name: 'Approve' }), null);
});

const renderHandlers = () => {
  let listener: ((event: ServerEvent) => void) | null = null;
  let pending: PendingPermissionRequest[] = [];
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
    pendingPermissionRequests: [],
    setPendingPermissionRequests: (next) => {
      pending = typeof next === 'function' ? next(pending) : next;
    },
    streamTimerRef: { current: null },
    accumulatedStreamRef: { current: '' },
    lastSeqRef: { current: new Map() },
    statusCheckSentAtRef: { current: new Map() },
    requestLatestMessages: async () => {},
    sessionStore: { appendRealtime: () => {} } as unknown as SessionStore,
  }));
  const dispatch = (event: Record<string, unknown>) => act(() => { listener?.(event as ServerEvent); });
  return { dispatch, getPending: () => pending };
};

test('exitPlanModeIsActionableForHookRequests: a terminal plan asks for attention, a chat run plan does not', () => {
  const { dispatch, getPending } = renderHandlers();

  dispatch({ kind: 'permission_request', sessionId: 'viewed-session', requestId: 'perm_1', toolName: 'ExitPlanMode', input: PLAN_INPUT });
  assert.equal(vi.mocked(playSessionNotification).mock.calls.length, 0);

  dispatch({
    kind: 'permission_request',
    sessionId: 'viewed-session',
    requestId: 'hook_plan',
    toolName: 'ExitPlanMode',
    input: PLAN_INPUT,
    context: { source: 'terminal-hook' },
  });
  assert.deepEqual(vi.mocked(playSessionNotification).mock.calls, [[{ event: 'attention', sessionId: 'viewed-session' }]]);
  assert.ok(getPending().some((request) => request.requestId === 'hook_plan'));
});
