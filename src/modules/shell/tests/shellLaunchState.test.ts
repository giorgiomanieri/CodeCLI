import { act, renderHook } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useShellConnection } from '@/modules/shell/hooks/useShellConnection';
import { displayedBypassPermissions, nextBypassPermissionsWish } from '@/modules/shell/utils/bypassToggle';
import { TERMINAL_INIT_DELAY_MS } from '@/shared/constants';
import { readRunningBypassPermissions } from '@/shared/runningShellMode';
import type { Project, ProjectSession } from '@/shared/types';

/**
 * The chat's "no confirmations" notice and the terminal header follow the mode the claude in the
 * pty really runs in (the server's shell_state), not the stored wish, which only applies from the
 * next launch. And the first launch waits for the server's preferences, so the one-time reset of
 * an inherited "skip permissions" happens before it.
 */

const hydration: { pending: Promise<void> | null } = { pending: null };

vi.mock('@/shared/userSettings', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pendingUserPreferencesHydration: () => hydration.pending,
}));

vi.mock('@/modules/shell/utils/socket', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getShellWebSocketUrl: () => 'ws://localhost/shell',
}));

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;

  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];

  constructor() {
    FakeSocket.last = this;
  }

  send(payload: string) {
    this.sent.push(payload);
  }

  close() {
    this.readyState = 3;
  }
}

const ref = <T,>(value: T): MutableRefObject<T> => ({ current: value });

function connect(bypassPermissionsRef = ref(false)) {
  const view = renderHook(() =>
    useShellConnection({
      wsRef: ref<WebSocket | null>(null),
      terminalRef: ref({ write: vi.fn(), cols: 80, rows: 24 } as unknown as Terminal | null),
      fitAddonRef: ref({ fit: vi.fn() } as unknown as FitAddon | null),
      selectedProjectRef: ref<Project | null | undefined>({ fullPath: '/tmp/p', path: '/tmp/p' } as Project),
      selectedSessionRef: ref<ProjectSession | null | undefined>({ id: 'sess-1' } as ProjectSession),
      initialCommandRef: ref<string | null | undefined>(null),
      isPlainShellRef: ref(false),
      bypassPermissionsRef,
      isDarkModeRef: ref(true),
      onProcessCompleteRef: ref<((exitCode: number) => void) | null | undefined>(null),
      isInitialized: true,
      autoConnect: false,
      closeSocket: vi.fn(),
      clearTerminalScreen: vi.fn(),
    }),
  );
  act(() => { view.result.current.connectToShell(); });
  act(() => { FakeSocket.last?.onopen?.(); });
  return { view, socket: FakeSocket.last! };
}

const initsOf = (socket: FakeSocket) =>
  socket.sent.map((payload) => JSON.parse(payload)).filter((message) => message.type === 'init');

describe('the mode the terminal runs in', () => {
  beforeEach(() => {
    FakeSocket.last = null;
    hydration.pending = null;
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('comes from the server and is shared with the chat of its session until the socket closes', () => {
    const { view, socket } = connect();
    expect(view.result.current.launchBypassPermissions).toBe(null);

    act(() => { socket.onmessage?.({ data: JSON.stringify({ type: 'shell_state', bypassPermissions: true }) }); });
    expect(view.result.current.launchBypassPermissions).toBe(true);
    expect(readRunningBypassPermissions('sess-1')).toBe(true);

    act(() => { socket.onclose?.(); });
    expect(view.result.current.launchBypassPermissions).toBe(null);
    expect(readRunningBypassPermissions('sess-1')).toBe(null);
  });

  it('the first launch waits for the preferences under way, then sends what they decided', async () => {
    let finish: () => void = () => undefined;
    hydration.pending = new Promise<void>((resolve) => { finish = resolve; });
    const bypassPermissionsRef = ref(true);
    const { socket } = connect(bypassPermissionsRef);

    await act(async () => { await vi.advanceTimersByTimeAsync(TERMINAL_INIT_DELAY_MS * 5); });
    expect(initsOf(socket)).toEqual([]);

    // The one-time reset switched the inherited bypass off.
    bypassPermissionsRef.current = false;
    await act(async () => {
      finish();
      await vi.advanceTimersByTimeAsync(TERMINAL_INIT_DELAY_MS);
    });
    expect(initsOf(socket).map((init) => init.bypassPermissions)).toEqual([false]);
  });

  it('with no preferences under way the launch is not delayed', () => {
    const { socket } = connect();
    act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS); });
    expect(initsOf(socket)).toHaveLength(1);
  });
});

describe('the header toggle', () => {
  it('shows the running mode while there is one, else the wish for the next launch', () => {
    expect(displayedBypassPermissions(true, false)).toBe(true);
    expect(displayedBypassPermissions(false, true)).toBe(false);
    expect(displayedBypassPermissions(null, true)).toBe(true);
  });

  it('switches away from what it shows', () => {
    // Running with the bypass while the wish is already off: the click turns it off, not on.
    expect(nextBypassPermissionsWish(true, false)).toBe(false);
    expect(nextBypassPermissionsWish(false, true)).toBe(true);
    expect(nextBypassPermissionsWish(null, false)).toBe(true);
  });
});
