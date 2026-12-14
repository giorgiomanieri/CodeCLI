import assert from 'node:assert/strict';

import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { AppTab, ChatTerminalInput, Project, ProjectSession, ShellInputBridge } from '@/shared/types';

/**
 * Split view puts the chat and the Shell side by side on the same session: the
 * chat stays live (so it reloads whenever the terminal writes to the session's
 * transcript, through the existing external-update path) and its composer
 * writes to the terminal. It is
 * a Claude-only, desktop-only layout of the chat and shell tabs; everywhere
 * else the workspace renders exactly as before.
 */

type ChatProps = { isActive: boolean; terminalInput?: ChatTerminalInput | null; onShowShell?: () => void };
type ShellProps = { isActive?: boolean; isVisible?: boolean; inputBridge?: ShellInputBridge | null };
type HeaderProps = {
  canSplitView?: boolean;
  isSplitView?: boolean;
  sendsToTerminal?: boolean;
  onToggleSplitView?: () => void;
  onToggleSendsToTerminal?: () => void;
  isShellHidden?: boolean;
  onToggleShellHidden?: () => void;
};

const captured: { chat: ChatProps | null; shell: ShellProps | null; header: HeaderProps | null } = {
  chat: null,
  shell: null,
  header: null,
};
const state = {
  preferences: { chatShellSplit: true, chatShellSplitHideShell: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false },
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
vi.mock('@/modules/file-tree', () => ({ FileTree: () => null }));
vi.mock('@/modules/git-panel', () => ({ GitPanel: () => null }));
vi.mock('@/modules/plugins', () => ({ PluginTabContent: () => null }));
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

beforeEach(() => {
  captured.chat = null;
  captured.shell = null;
  captured.header = null;
  state.preferences = { chatShellSplit: true, chatShellSplitHideShell: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false };
  state.provider = 'claude';
  state.setPreference = vi.fn();
});

afterEach(() => {
  vi.clearAllMocks();
});

test('split view renders chat and shell together when enabled on chat or shell tab', () => {
  for (const activeTab of ['chat', 'shell'] as AppTab[]) {
    const view = renderWorkspace({ activeTab });
    assert.ok(screen.getByTestId('chat'));
    assert.ok(screen.getByTestId('shell'));
    assert.equal(captured.chat?.isActive, true, `chat is live on the ${activeTab} tab`);
    assert.equal(captured.shell?.isActive, true, `shell is live on the ${activeTab} tab`);
    view.unmount();
  }
});

test('split view is ignored on mobile', () => {
  renderWorkspace({ activeTab: 'chat', isMobile: true });

  assert.equal(screen.queryByTestId('shell'), null);
  assert.equal(captured.chat?.terminalInput ?? null, null);
  assert.equal(captured.header?.canSplitView, false);
});

test('split view is ignored on other tabs', () => {
  renderWorkspace({ activeTab: 'files' });

  assert.equal(screen.queryByTestId('shell'), null);
  assert.equal(captured.chat?.isActive, false);
  assert.equal(captured.chat?.terminalInput ?? null, null);
});

test('split view passes terminalInput enabled to the chat and the same bridge to the shell', () => {
  renderWorkspace({ activeTab: 'chat' });

  assert.equal(captured.chat?.terminalInput?.enabled, true);
  assert.ok(captured.shell?.inputBridge, 'the shell lends its input');
  assert.equal(captured.chat?.terminalInput?.bridge, captured.shell?.inputBridge, 'chat and shell share one bridge');
});

test('split view is off for providers other than claude', () => {
  state.provider = 'codex';
  renderWorkspace({ activeTab: 'chat', session: { id: 'codex-session', __provider: 'codex' } as ProjectSession });

  assert.equal(screen.queryByTestId('shell'), null);
  assert.equal(captured.chat?.terminalInput ?? null, null);
  assert.equal(captured.header?.canSplitView, false);
});

test('split preference off keeps the tabs exclusive', () => {
  state.preferences = { ...state.preferences, chatShellSplit: false };
  renderWorkspace({ activeTab: 'chat' });

  assert.equal(screen.queryByTestId('shell'), null);
  assert.equal(captured.chat?.terminalInput ?? null, null);
  assert.equal(captured.header?.isSplitView, false);
  assert.equal(captured.header?.canSplitView, true);
});

test('the header toggles the split preference', () => {
  renderWorkspace({ activeTab: 'chat' });

  act(() => { captured.header?.onToggleSplitView?.(); });

  assert.deepEqual(state.setPreference.mock.calls[0], ['chatShellSplit', false]);
});

test('turning off send to terminal keeps the chat live as a read-only mirror', () => {
  renderWorkspace({ activeTab: 'chat' });

  act(() => { captured.header?.onToggleSendsToTerminal?.(); });

  assert.equal(captured.chat?.terminalInput?.enabled, false);
  // Still live, so its transcript keeps reloading when the terminal writes to it.
  assert.equal(captured.chat?.isActive, true);
  assert.equal(captured.header?.sendsToTerminal, false);
});

test('hiding the shell keeps it mounted and connected but out of the layout', () => {
  state.preferences = { ...state.preferences, chatShellSplitHideShell: true };
  renderWorkspace({ activeTab: 'chat' });

  const shell = screen.getByTestId('shell');
  assert.ok(shell.closest('.hidden'), 'the shell sits in a hidden container');
  assert.equal(captured.shell?.isVisible, false);
  assert.equal(screen.queryByRole('separator'), null, 'no divider while the shell is hidden');
  // The chat pane holds the chat and, beside it, the side questions panel.
  assert.equal((screen.getByTestId('chat').closest('[style]') as HTMLElement | null)?.style.width, '100%');
  assert.equal(captured.chat?.terminalInput?.bridge.isReady(), true, 'the composer can still write to the hidden terminal');
  assert.equal(captured.header?.isShellHidden, true);
});

test('with the shell shown the divider is back and the shell is visible', () => {
  renderWorkspace({ activeTab: 'chat' });

  assert.equal(captured.shell?.isVisible, true);
  assert.ok(screen.getByRole('separator'));
  assert.equal(captured.header?.isShellHidden, false);
});

test('hiding the shell does nothing outside the split view', () => {
  state.preferences = { ...state.preferences, chatShellSplit: false, chatShellSplitHideShell: true };
  renderWorkspace({ activeTab: 'chat' });

  assert.equal(captured.header?.isShellHidden, false);
  assert.equal(screen.queryByTestId('shell'), null);
});

test('the header button flips the hide-shell preference', () => {
  renderWorkspace({ activeTab: 'chat' });

  act(() => { captured.header?.onToggleShellHidden?.(); });

  assert.deepEqual(state.setPreference.mock.calls[0], ['chatShellSplitHideShell', true]);
});

test('the chat can bring a hidden shell back', () => {
  state.preferences = { ...state.preferences, chatShellSplitHideShell: true };
  renderWorkspace({ activeTab: 'chat' });

  act(() => { captured.chat?.onShowShell?.(); });

  assert.deepEqual(state.setPreference.mock.calls[0], ['chatShellSplitHideShell', false]);
});
