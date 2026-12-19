import assert from 'node:assert/strict';

import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { AppTab, Project, ProjectSession } from '@/shared/types';

/**
 * The workspace shows only what the app still needs: the chat, the browser
 * (when enabled) and plugin tabs. Files, git, tasks and the code editor are
 * gone from the navigation, and a tab saved from an older version lands on chat.
 */

const state = { browserUse: false };
const captured: { onFileOpen?: (path: string) => void } = {};

const revealState = vi.hoisted(() => ({ isThisComputer: false, reveal: (..._args: unknown[]) => Promise.resolve(true) }));
vi.mock('@/modules/chat', () => ({
  isThisComputer: () => revealState.isThisComputer,
  revealInFileManager: (...args: unknown[]) => revealState.reveal(...args),
  ChatInterface: (props: { onFileOpen?: (path: string) => void }) => {
    captured.onFileOpen = props.onFileOpen;
    return <div data-testid="chat" />;
  },
  SideQuestionsPanel: () => null,
  resolveSideQuestionsPanel: () => ({ inPanel: false, visible: false }),
  useOnSideQuestionThreadStarted: () => undefined,
  useSideQuestionThreadCount: () => 0,
  useSessionModel: () => null,
}));
vi.mock('@/modules/standalone-shell', () => ({ StandaloneShell: () => null }));
vi.mock('@/modules/project-workspace/WorkspaceHeader', () => ({ default: () => null }));
vi.mock('@/modules/project-workspace/TerminalHooksPrompt', () => ({ default: () => null }));
vi.mock('@/modules/plugins', () => ({
  PluginTabContent: () => <div data-testid="plugin-content" />,
  PluginIcon: () => null,
  usePlugins: () => ({
    plugins: [{ name: 'demo', displayName: 'Demo plugin', description: '', enabled: true, icon: '' }],
  }),
}));
vi.mock('@/modules/browser-use', () => ({
  BrowserUsePanel: () => <div data-testid="browser-panel" />,
  useBrowserUseEnabled: () => state.browserUse,
}));
vi.mock('@/modules/command-palette', () => ({ usePaletteOpsRegister: () => undefined }));
// The hidden modules: if the workspace still mounted one, its marker would show.
vi.mock('@/modules/file-tree', () => ({ FileTree: () => <div data-testid="file-tree" /> }));
vi.mock('@/modules/git-panel', () => ({ GitPanel: () => <div data-testid="git-panel" /> }));
vi.mock('@/modules/task-master', () => ({
  TaskMasterPanel: () => <div data-testid="task-master" />,
  useTaskMasterProjectSync: () => undefined,
  useTasksSettings: () => ({ tasksEnabled: true, isTaskMasterInstalled: true }),
}));
vi.mock('@/modules/code-editor', () => ({
  EditorSidebar: () => <div data-testid="editor-sidebar" />,
  useEditorSidebar: () => ({
    editingFile: { name: 'a.ts', path: '/a.ts' },
    editorWidth: 600,
    editorExpanded: true,
    hasManualWidth: false,
    resizeHandleRef: { current: null },
    handleFileOpen: () => true,
    handleCloseEditor: () => undefined,
    handleToggleEditorExpand: () => undefined,
    handleResizeStart: () => undefined,
    handleUnsavedChangesChange: () => undefined,
  }),
}));
vi.mock('@/shared/context/UiPreferencesContext', () => ({
  useUiPreferences: () => ({ terminalPanelOpen: false, showRawParameters: false, showThinking: true, sendByCtrlEnter: false, newSessionsInTerminal: true }),
  useSetUiPreference: () => vi.fn(),
}));
vi.mock('@/shared/selectedProvider', () => ({ readSelectedProvider: () => 'claude' }));
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => ({ isConnected: true }) }));
vi.mock('@/shared/api', () => ({
  api: {
    projects: () => Promise.resolve({ ok: true, json: async () => [] }),
    projectTaskmaster: () => Promise.resolve({ ok: false }),
    sessionDetails: () => Promise.resolve({ ok: false }),
    projectSessions: () => Promise.resolve({ ok: false }),
    user: { savePreferences: () => Promise.resolve({ ok: true }) },
  },
}));

const { default: WorkspaceMain } = await import('@/modules/project-workspace/WorkspaceMain');
const { default: WorkspaceTabs } = await import('@/modules/project-workspace/WorkspaceTabs');
const { useProjectsState } = await import('@/modules/project-workspace/hooks/useProjectsState');

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/p', path: '/tmp/p' };
const SESSION = { id: 'session-1', __provider: 'claude' } as ProjectSession;

const renderWorkspace = (activeTab: AppTab) => render(
  <WorkspaceMain
    selectedProject={PROJECT}
    selectedSession={SESSION}
    activeTab={activeTab}
    setActiveTab={() => undefined}
    ws={null}
    sendMessage={() => undefined}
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
  />,
);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
  state.browserUse = false;
});

afterEach(() => {
  vi.clearAllMocks();
});

test('onlyChatBrowserAndPluginTabs', () => {
  state.browserUse = true;
  render(<WorkspaceTabs activeTab="chat" setActiveTab={() => undefined} shouldShowBrowserTab />);

  const labels = screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'));
  assert.deepEqual(labels, ['Chat', 'Browser', 'Mods', 'Demo plugin']);
});

test('the browser tab appears only when browser use is enabled', () => {
  render(<WorkspaceTabs activeTab="chat" setActiveTab={() => undefined} shouldShowBrowserTab={false} />);

  const labels = screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'));
  assert.deepEqual(labels, ['Chat', 'Mods', 'Demo plugin']);
});

test('noEditorSidebar', () => {
  // Even if every hidden module were ready to show something, none is mounted.
  for (const tab of ['chat', 'files', 'git', 'tasks'] as unknown as AppTab[]) {
    const view = renderWorkspace(tab);
    for (const id of ['editor-sidebar', 'file-tree', 'git-panel', 'task-master']) {
      assert.equal(screen.queryByTestId(id), null, `${id} on tab ${tab}`);
    }
    assert.ok(screen.getByTestId('chat'), 'the chat is always mounted');
    view.unmount();
  }
});

test('savedFilesTabFallsBackToChat', async () => {
  const activeTabFor = async (saved: string | null) => {
    localStorage.clear();
    if (saved) localStorage.setItem('activeTab', saved);
    const { result, unmount } = renderHook(() => useProjectsState({
      sessionId: undefined,
      navigate: vi.fn(),
      subscribe: () => () => undefined,
      isMobile: false,
      isSessionProcessing: () => false,
    }));
    await waitFor(() => assert.equal(result.current.isLoadingProjects, false));
    const tab = result.current.activeTab;
    unmount();
    return tab;
  };

  for (const saved of ['files', 'git', 'tasks', 'shell', null]) {
    assert.equal(await activeTabFor(saved), 'chat', `saved ${saved}`);
  }
  assert.equal(await activeTabFor('browser'), 'browser');
  assert.equal(await activeTabFor('plugin:demo'), 'plugin:demo');
});

test('fileClickCopiesPathAndShowsToast', async () => {
  await i18n.changeLanguage('it');
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  renderWorkspace('chat');

  await act(async () => { captured.onFileOpen?.('/repo/src/a.ts'); });

  assert.deepEqual(writeText.mock.calls, [['/repo/src/a.ts']]);
  assert.equal(screen.getByRole('status').textContent, 'Percorso copiato');
});

test('onThisComputerAFileClickOpensItsFolder', async () => {
  const reveal = vi.fn((..._args: unknown[]) => Promise.resolve(true));
  revealState.isThisComputer = true;
  revealState.reveal = reveal;
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    renderWorkspace('chat');
    await act(async () => { captured.onFileOpen?.('/repo/src/a.ts'); });
    assert.equal(reveal.mock.calls.length, 1);
    assert.equal(reveal.mock.calls[0][0], '/repo/src/a.ts');
    assert.equal(writeText.mock.calls.length, 0);
  } finally {
    revealState.isThisComputer = false;
    revealState.reveal = () => Promise.resolve(true);
  }
});

test('clipboardFailureShowsThePath', async () => {
  await i18n.changeLanguage('it');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false });
  renderWorkspace('chat');

  await act(async () => { captured.onFileOpen?.('/repo/src/a.ts'); });

  assert.equal(screen.getByRole('status').textContent, 'Percorso: /repo/src/a.ts');
});

test('opening a session brings the chat back from any other tab', async () => {
  for (const saved of ['mods', 'browser', 'plugin:demo']) {
    localStorage.setItem('activeTab', saved);
    const { result, unmount } = renderHook(() => useProjectsState({
      sessionId: undefined,
      navigate: vi.fn(),
      subscribe: () => () => undefined,
      isMobile: false,
      isSessionProcessing: () => false,
    }));
    await waitFor(() => assert.equal(result.current.isLoadingProjects, false));
    act(() => result.current.handleSessionSelect(SESSION));
    assert.equal(result.current.activeTab, 'chat', `from ${saved}`);
    unmount();
  }
});
