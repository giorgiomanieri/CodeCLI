import assert from 'node:assert/strict';

import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { AppTab, ChatTerminalInput, Project, ProjectSession, ShellInputBridge } from '@/shared/types';

/**
 * The chat is the only view of a session: it always renders, and a hidden
 * bridge Shell (role 'bridge') is always mounted behind it so the composer can
 * write to the session's shared pty. The terminal is an emergency panel
 * (role 'panel') that the header button opens beside the chat, over it on
 * mobile. Sessions of other providers keep the chat as it was, with no pty.
 */

type ChatProps = { isActive: boolean; terminalInput?: ChatTerminalInput | null; onShowShell?: () => void };
type ShellProps = { isActive?: boolean; isVisible?: boolean; inputBridge?: ShellInputBridge | null; role?: string };
type HeaderProps = {
  isTerminalPanelOpen?: boolean;
  onToggleTerminalPanel?: () => void;
};

const captured: { chat: ChatProps | null; shells: Record<string, ShellProps>; header: HeaderProps | null } = {
  chat: null,
  shells: {},
  header: null,
};
const state = {
  preferences: { terminalPanelOpen: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false, newSessionsInTerminal: true },
  provider: 'claude',
  setPreference: vi.fn(),
};

vi.mock('@/modules/chat', () => ({
  ChatInterface: (props: ChatProps) => {
    captured.chat = props;
    return <div data-testid="chat" />;
  },
  // The side questions panel has its own tests; here it is never on screen.
  SideQuestionsPanel: () => null,
  resolveSideQuestionsPanel: () => ({ inPanel: false, visible: false }),
  useOnSideQuestionThreadStarted: () => undefined,
  useSideQuestionThreadCount: () => 0,
}));
vi.mock('@/modules/standalone-shell', () => ({
  StandaloneShell: (props: ShellProps) => {
    captured.shells[props.role ?? 'panel'] = props;
    // Like the real Shell: lends its input to the bridge while it is mounted.
    useEffect(() => props.inputBridge?.attach(() => true), [props.inputBridge]);
    return <div data-testid={`shell-${props.role ?? 'panel'}`} />;
  },
}));
vi.mock('@/modules/project-workspace/WorkspaceHeader', () => ({
  default: (props: HeaderProps) => {
    captured.header = props;
    return null;
  },
}));
vi.mock('@/modules/file-tree', () => ({ FileTree: () => null }));
vi.mock('@/modules/git-panel', () => ({ GitPanel: () => null }));
vi.mock('@/modules/plugins', () => ({ PluginTabContent: () => null, usePlugins: () => ({ plugins: [] }), PluginIcon: () => null }));
vi.mock('@/modules/browser-use', () => ({ BrowserUsePanel: () => null, useBrowserUseEnabled: () => false }));
vi.mock('@/modules/command-palette', () => ({ usePaletteOpsRegister: () => undefined }));
vi.mock('@/modules/task-master', () => ({
  TaskMasterPanel: () => null,
  useTaskMasterProjectSync: () => undefined,
  useTasksSettings: () => ({ tasksEnabled: false, isTaskMasterInstalled: false }),
}));
vi.mock('@/modules/code-editor', () => ({
  EditorSidebar: () => null,
  useEditorSidebar: () => ({
    editingFile: null,
    editorWidth: 0,
    editorExpanded: false,
    hasManualWidth: false,
    resizeHandleRef: { current: null },
    handleFileOpen: () => false,
    handleCloseEditor: () => undefined,
    handleToggleEditorExpand: () => undefined,
    handleResizeStart: () => undefined,
    handleUnsavedChangesChange: () => undefined,
  }),
}));
vi.mock('@/modules/project-workspace/hooks/useFileOpenResolver', () => ({ useFileOpenResolver: () => () => undefined }));
vi.mock('@/shared/context/UiPreferencesContext', () => ({
  useUiPreferences: () => state.preferences,
  useSetUiPreference: () => state.setPreference,
}));
vi.mock('@/shared/selectedProvider', () => ({ readSelectedProvider: () => state.provider }));
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => ({ isConnected: true }) }));
vi.mock('@/modules/project-workspace/TerminalHooksPrompt', () => ({ default: () => null }));

const { default: WorkspaceMain } = await import('@/modules/project-workspace/WorkspaceMain');

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one', path: '/tmp/project-one' };
const SESSION = { id: 'session-1', __provider: 'claude' } as ProjectSession;

const renderWorkspace = (options: { activeTab: AppTab; isMobile?: boolean; session?: ProjectSession | null }) => render(
  <WorkspaceMain
    selectedProject={PROJECT}
    selectedSession={options.session === undefined ? SESSION : options.session}
    activeTab={options.activeTab}
    setActiveTab={() => undefined}
    ws={null}
    sendMessage={() => undefined}
    isMobile={options.isMobile ?? false}
    onMenuClick={() => undefined}
    isLoading={false}
    onNavigateToSession={() => undefined}
    onNewSession={() => undefined}
    onSessionEstablished={() => undefined}
    onShowSettings={() => undefined}
    externalMessageUpdate={0}
    newSessionTrigger={0}
    onProjectSelect={() => undefined}
    onProjectsRefresh={() => undefined}
    onRenameSession={async () => true}
  />,
);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  captured.chat = null;
  captured.shells = {};
  captured.header = null;
  state.preferences = { terminalPanelOpen: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false, newSessionsInTerminal: true };
  state.provider = 'claude';
  state.setPreference = vi.fn();
});

afterEach(() => {
  vi.clearAllMocks();
});

test('the chat always renders, on desktop, on mobile and for other providers', () => {
  for (const options of [
    { activeTab: 'chat' as AppTab },
    { activeTab: 'chat' as AppTab, isMobile: true },
  ]) {
    const view = renderWorkspace(options);
    assert.ok(screen.getByTestId('chat'));
    assert.equal(captured.chat?.isActive, true);
    view.unmount();
  }

  state.provider = 'codex';
  renderWorkspace({ activeTab: 'chat', session: { id: 'codex-session', __provider: 'codex' } as ProjectSession });
  assert.ok(screen.getByTestId('chat'));
  assert.equal(captured.chat?.isActive, true);
});

test('there is no shell tab: the tab list has chat, files and git only', async () => {
  const { default: WorkspaceTabs } = await import('@/modules/project-workspace/WorkspaceTabs');
  render(<WorkspaceTabs activeTab="chat" setActiveTab={() => undefined} shouldShowTasksTab={false} shouldShowBrowserTab={false} />);

  const labels = screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'));
  assert.deepEqual(labels, ['Chat', 'Files', 'Source Control']);
});

test('the terminal button toggles the panel preference', () => {
  renderWorkspace({ activeTab: 'chat' });
  assert.equal(captured.header?.isTerminalPanelOpen, false);

  act(() => { captured.header?.onToggleTerminalPanel?.(); });
  assert.deepEqual(state.setPreference.mock.calls[0], ['terminalPanelOpen', true]);
});

test('the terminal button closes an open panel', () => {
  state.preferences = { ...state.preferences, terminalPanelOpen: true };
  renderWorkspace({ activeTab: 'chat' });
  assert.equal(captured.header?.isTerminalPanelOpen, true);

  act(() => { captured.header?.onToggleTerminalPanel?.(); });
  assert.deepEqual(state.setPreference.mock.calls[0], ['terminalPanelOpen', false]);
});

test('the bridge shell is mounted, hidden and ready while the panel is closed', () => {
  renderWorkspace({ activeTab: 'chat' });

  assert.deepEqual(Object.keys(captured.shells), ['bridge']);
  const bridge = captured.shells.bridge;
  assert.equal(bridge.isVisible, false);
  assert.ok(screen.getByTestId('shell-bridge').closest('.hidden'), 'the bridge sits in a hidden container');
  assert.ok(bridge.inputBridge, 'the bridge lends its input');
  assert.equal(captured.chat?.terminalInput?.bridge, bridge.inputBridge, 'chat and bridge share one input');
  assert.equal(captured.chat?.terminalInput?.enabled, true);
  assert.equal(captured.chat?.terminalInput?.bridge.isReady(), true, 'ready without opening the panel');
});

test('the bridge shell is also there on mobile and on other tabs', () => {
  const mobile = renderWorkspace({ activeTab: 'chat', isMobile: true });
  assert.equal(captured.shells.bridge?.role, 'bridge');
  assert.equal(captured.chat?.terminalInput?.bridge.isReady(), true);
  mobile.unmount();

  captured.shells = {};
  renderWorkspace({ activeTab: 'files' });
  assert.equal(captured.shells.bridge?.role, 'bridge');
});

test('the panel mounts a second shell with the panel role beside the bridge', () => {
  state.preferences = { ...state.preferences, terminalPanelOpen: true };
  renderWorkspace({ activeTab: 'chat' });

  assert.equal(captured.shells.panel?.role, 'panel');
  assert.equal(captured.shells.panel?.isVisible, true);
  assert.equal(captured.shells.panel?.inputBridge ?? null, null, 'only the bridge lends input');
  assert.equal(captured.shells.bridge?.role, 'bridge');
  assert.ok(screen.getByRole('separator'), 'a divider sits between chat and panel on desktop');
  assert.equal(captured.chat?.isActive, true, 'the chat stays live beside the panel');
});

test('the panel is closed by default and not mounted', () => {
  renderWorkspace({ activeTab: 'chat' });

  assert.equal(captured.shells.panel, undefined);
  assert.equal(screen.queryByRole('region', { name: 'Terminal' }), null);
  assert.equal(screen.queryByRole('separator'), null);
});

test('on mobile the panel covers the chat and has no divider', () => {
  state.preferences = { ...state.preferences, terminalPanelOpen: true };
  renderWorkspace({ activeTab: 'chat', isMobile: true });

  const panel = screen.getByRole('region', { name: 'Terminal' });
  assert.ok(panel.className.includes('absolute inset-0'));
  assert.equal(screen.queryByRole('separator'), null);
  assert.equal(captured.shells.panel?.role, 'panel');
});

test('the panel close button clears the preference', () => {
  state.preferences = { ...state.preferences, terminalPanelOpen: true };
  renderWorkspace({ activeTab: 'chat' });

  fireEvent.click(screen.getByRole('button', { name: 'Close terminal' }));

  assert.deepEqual(state.setPreference.mock.calls[0], ['terminalPanelOpen', false]);
});

test('the chat can open the panel', () => {
  renderWorkspace({ activeTab: 'chat' });

  act(() => { captured.chat?.onShowShell?.(); });

  assert.deepEqual(state.setPreference.mock.calls[0], ['terminalPanelOpen', true]);
});

test('the panel is only shown on the chat tab', () => {
  state.preferences = { ...state.preferences, terminalPanelOpen: true };
  renderWorkspace({ activeTab: 'files' });

  assert.equal(captured.shells.panel, undefined);
  assert.equal(captured.chat?.isActive, false);
});

test('other providers get no bridge, no panel and no terminal button', () => {
  state.provider = 'codex';
  state.preferences = { ...state.preferences, terminalPanelOpen: true };
  renderWorkspace({ activeTab: 'chat', session: { id: 'codex-session', __provider: 'codex' } as ProjectSession });

  assert.deepEqual(captured.shells, {});
  assert.equal(captured.chat?.terminalInput ?? null, null);
  assert.equal(captured.header?.isTerminalPanelOpen, false);
  assert.equal(captured.header?.onToggleTerminalPanel, undefined);
});
