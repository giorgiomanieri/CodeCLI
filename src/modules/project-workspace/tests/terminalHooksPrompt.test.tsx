import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { AppTab, ChatTerminalInput, Project, ProjectSession, ShellInputBridge } from '@/shared/types';

/**
 * For a Claude session the workspace tells the server which session's terminal hooks
 * this client shows (`terminal-hooks.watch`), so Claude Code's permission
 * prompts and alerts reach this chat; and, while the hooks are not installed,
 * it offers to install them once per browser session.
 */

type ChatProps = { isActive: boolean; terminalInput?: ChatTerminalInput | null; onShowShell?: () => void };
type ShellProps = { isActive?: boolean; isVisible?: boolean; inputBridge?: ShellInputBridge | null };
type HeaderProps = Record<string, unknown>;

const captured: { chat: ChatProps | null; shell: ShellProps | null; header: HeaderProps | null } = {
  chat: null,
  shell: null,
  header: null,
};
const state = {
  preferences: { terminalPanelOpen: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false },
  provider: 'claude',
  setPreference: vi.fn(),
  isConnected: true,
};

const revealState = vi.hoisted(() => ({ isThisComputer: false, reveal: (..._args: unknown[]) => Promise.resolve(true) }));
vi.mock('@/modules/chat', () => ({
  isThisComputer: () => revealState.isThisComputer,
  revealInFileManager: (...args: unknown[]) => revealState.reveal(...args),
  ChatInterface: (props: ChatProps) => {
    captured.chat = props;
    return <div data-testid="chat" />;
  },
  // The side questions panel has its own tests; here it is never on screen.
  SideQuestionsPanel: () => null,
  resolveSideQuestionsPanel: () => ({ inPanel: false, visible: false }),
  useOnSideQuestionThreadStarted: () => undefined,
  useSideQuestionThreadCount: () => 0,
  useSessionModel: () => null,
}));
vi.mock('@/modules/standalone-shell', () => ({
  StandaloneShell: (props: ShellProps) => {
    captured.shell = props;
    // Like the real Shell: lends its input to the bridge while it is mounted.
    useEffect(() => props.inputBridge?.attach(() => true), [props.inputBridge]);
    return <div data-testid="shell" />;
  },
}));
vi.mock('@/modules/project-workspace/WorkspaceHeader', () => ({
  default: (props: HeaderProps) => {
    captured.header = props;
    return null;
  },
}));
vi.mock('@/modules/plugins', () => ({ PluginTabContent: () => null }));
vi.mock('@/modules/browser-use', () => ({ BrowserUsePanel: () => null, useBrowserUseEnabled: () => false }));
vi.mock('@/modules/command-palette', () => ({ usePaletteOpsRegister: () => undefined }));
vi.mock('@/shared/context/UiPreferencesContext', () => ({
  useUiPreferences: () => state.preferences,
  useSetUiPreference: () => state.setPreference,
}));
vi.mock('@/shared/selectedProvider', () => ({ readSelectedProvider: () => state.provider }));

vi.mock('@/shared/context/WebSocketContext', () => ({
  useWebSocket: () => ({ isConnected: state.isConnected }),
}));

const { default: WorkspaceMain } = await import('@/modules/project-workspace/WorkspaceMain');

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one', path: '/tmp/project-one' };
const SESSION = { id: 'session-1', __provider: 'claude' } as ProjectSession;
const OTHER_SESSION = { id: 'session-2', __provider: 'claude' } as ProjectSession;

type Options = { activeTab: AppTab; session?: ProjectSession | null; sendMessage: (message: unknown) => void; agentId?: string | null };

const workspace = (options: Options) => (
  <WorkspaceMain
    selectedProject={PROJECT}
    selectedSession={options.session === undefined ? SESSION : options.session}
    activeTab={options.activeTab}
    setActiveTab={() => undefined}
    ws={null}
    sendMessage={options.sendMessage}
    isMobile={false}
    onMenuClick={() => undefined}
    isLoading={false}
    onNavigateToSession={() => undefined}
    onNewSession={() => undefined}
    onSessionEstablished={() => undefined}
    onShowSettings={() => undefined}
    externalMessageUpdate={0}
    newSessionTrigger={0}
    onRenameSession={async () => true}
    routeAgentId={options.agentId ?? null}
  />
);

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
let installed = false;

beforeEach(async () => {
  await i18n.changeLanguage('en');
  captured.chat = null;
  captured.shell = null;
  captured.header = null;
  state.preferences = { terminalPanelOpen: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false };
  state.provider = 'claude';
  state.setPreference = vi.fn();
  state.isConnected = true;
  installed = false;
  sessionStorage.clear();
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/claude-hooks-settings' && (!init?.method || init.method === 'GET')) {
      return Promise.resolve(jsonResponse({ installed }));
    }
    if (url === '/api/claude-hooks-settings/install' && init?.method === 'POST') {
      installed = true;
      return Promise.resolve(jsonResponse({ installed: true }));
    }
    return Promise.resolve(jsonResponse({}, 404));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
});

const watchMessages = (sendMessage: ReturnType<typeof vi.fn>) =>
  sendMessage.mock.calls
    .map(([message]) => message as { type?: string; sessionId?: unknown })
    .filter((message) => message.type === 'terminal-hooks.watch')
    .map((message) => message.sessionId);

test('a Claude session is watched, switching session moves the watch, a non-Claude session sends null', () => {
  const sendMessage = vi.fn();
  const view = render(workspace({ activeTab: 'chat', sendMessage }));
  assert.deepEqual(watchMessages(sendMessage), ['session-1'], 'watched without opening the terminal panel');

  view.rerender(workspace({ activeTab: 'chat', session: OTHER_SESSION, sendMessage }));
  assert.deepEqual(watchMessages(sendMessage), ['session-1', null, 'session-2']);

  state.provider = 'codex';
  view.rerender(workspace({ activeTab: 'chat', session: { id: 'session-3', __provider: 'codex' } as ProjectSession, sendMessage }));
  assert.deepEqual(watchMessages(sendMessage), ['session-1', null, 'session-2', null]);
});

test('the watch is sent again after a reconnect', () => {
  const sendMessage = vi.fn();
  state.isConnected = false;
  const view = render(workspace({ activeTab: 'chat', sendMessage }));
  assert.deepEqual(watchMessages(sendMessage), []);

  state.isConnected = true;
  view.rerender(workspace({ activeTab: 'chat', sendMessage }));
  assert.equal(watchMessages(sendMessage).at(-1), 'session-1');
});

test('the activation prompt shows for a Claude session when the hooks are not installed, and Enable installs them', async () => {
  render(workspace({ activeTab: 'chat', sendMessage: vi.fn() }));

  await screen.findByText('Enable terminal permission alerts');
  fireEvent.click(screen.getByRole('button', { name: 'Enable' }));

  // assert.ok on a boolean: inspecting a DOM node for a failure message is very slow.
  await waitFor(() => assert.ok(screen.queryByText('Enable terminal permission alerts') === null));
  assert.ok(fetchMock.mock.calls.some(([url, init]) => url === '/api/claude-hooks-settings/install' && init?.method === 'POST'));
});

test('Not now hides the prompt with no calls, and it stays hidden in this browser session', async () => {
  const view = render(workspace({ activeTab: 'chat', sendMessage: vi.fn() }));

  await screen.findByText('Enable terminal permission alerts');
  const callsBefore = fetchMock.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));

  assert.equal(screen.queryByText('Enable terminal permission alerts'), null);
  assert.equal(fetchMock.mock.calls.length, callsBefore);

  view.unmount();
  render(workspace({ activeTab: 'chat', sendMessage: vi.fn() }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.equal(screen.queryByText('Enable terminal permission alerts'), null);
});

test('no prompt when the hooks are installed or for a non-Claude session', async () => {
  installed = true;
  const view = render(workspace({ activeTab: 'chat', sendMessage: vi.fn() }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.equal(screen.queryByText('Enable terminal permission alerts'), null);
  view.unmount();

  installed = false;
  state.provider = 'codex';
  render(workspace({ activeTab: 'chat', session: { id: 'session-3', __provider: 'codex' } as ProjectSession, sendMessage: vi.fn() }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.equal(screen.queryByText('Enable terminal permission alerts'), null);
});

test('the Italian prompt texts', async () => {
  await i18n.changeLanguage('it');
  render(workspace({ activeTab: 'chat', sendMessage: vi.fn() }));
  await screen.findByText('Attiva gli avvisi dei permessi del terminale');
  screen.getByRole('button', { name: 'Attiva' });
  screen.getByRole('button', { name: 'Non ora' });
});

test('a subagent view keeps watching its parent session, and going back watches it again so its questions come back', () => {
  const sendMessage = vi.fn();
  const view = render(workspace({ activeTab: 'chat', sendMessage }));
  assert.deepEqual(watchMessages(sendMessage), ['session-1']);

  view.rerender(workspace({ activeTab: 'chat', sendMessage, agentId: 'agent-1' }));
  assert.equal(watchMessages(sendMessage).at(-1), 'session-1', 'the parent stays watched in the subagent view');
  const flags = () => sendMessage.mock.calls
    .map(([message]) => message as { type?: string; sessionId?: unknown; viewingSubagent?: unknown })
    .filter((message) => message.type === 'terminal-hooks.watch' && message.sessionId)
    .map((message) => message.viewingSubagent === true);
  // The server then still notifies a question for the parent: nobody reads it here.
  assert.equal(flags().at(-1), true, 'the watch says it comes from a subagent view');

  view.rerender(workspace({ activeTab: 'chat', sendMessage }));
  // A fresh watch on return: the server replays the parent's open questions.
  const watches = watchMessages(sendMessage);
  assert.deepEqual(watches.slice(-2), [null, 'session-1']);
  assert.equal(flags().at(-1), false, 'back on the parent the watch is a plain one');
});
