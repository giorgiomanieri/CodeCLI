import { act, renderHook } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reconnectDelayMs, useShellConnection } from '@/modules/shell/hooks/useShellConnection';
import type { Project, ProjectSession } from '@/shared/types';

/**
 * A server that refuses connections (restarting, stopped, phone on a LAN with the PC off) must
 * not be hit by a new WebSocket every render: the Shell waits longer after each failure, from
 * about 1 s up to 30 s, with some jitter, and starts again from 1 s once a connection opens.
 */

vi.mock('@/modules/shell/utils/socket', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getShellWebSocketUrl: () => 'ws://localhost/shell',
}));

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static all: FakeSocket[] = [];

  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor() {
    FakeSocket.all.push(this);
  }

  send() {}

  close() {
    this.readyState = 3;
  }

  refuse() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
}

const ref = <T,>(value: T): MutableRefObject<T> => ({ current: value });

function mountAutoConnectingShell() {
  return renderHook(() =>
    useShellConnection({
      wsRef: ref<WebSocket | null>(null),
      terminalRef: ref({ write: vi.fn(), cols: 80, rows: 24 } as unknown as Terminal | null),
      fitAddonRef: ref({ fit: vi.fn() } as unknown as FitAddon | null),
      selectedProjectRef: ref<Project | null | undefined>({ fullPath: '/tmp/p', path: '/tmp/p' } as Project),
      selectedSessionRef: ref<ProjectSession | null | undefined>(null),
      initialCommandRef: ref<string | null | undefined>(null),
      isPlainShellRef: ref(false),
      bypassPermissionsRef: ref(false),
      isDarkModeRef: ref(true),
      onProcessCompleteRef: ref<((exitCode: number) => void) | null | undefined>(null),
      isInitialized: true,
      autoConnect: true,
      closeSocket: vi.fn(),
      clearTerminalScreen: vi.fn(),
    }),
  );
}

describe('reconnectDelayMs', () => {
  it('doubles from 1 s and stops at 30 s', () => {
    const middle = () => 0.5;
    expect([0, 1, 2, 3, 4, 5, 6, 20].map((attempt) => reconnectDelayMs(attempt, middle)))
      .toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });

  it('adds jitter around each step, never past 30 s', () => {
    expect(reconnectDelayMs(0, () => 0)).toBe(800);
    expect(reconnectDelayMs(0, () => 1)).toBe(1200);
    expect(reconnectDelayMs(10, () => 1)).toBe(30000);
  });
});

describe('shell reconnection', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits longer after each refused connection instead of retrying at once', () => {
    mountAutoConnectingShell();
    expect(FakeSocket.all).toHaveLength(1);

    act(() => { FakeSocket.all[0].refuse(); });
    expect(FakeSocket.all).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(999); });
    expect(FakeSocket.all).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(FakeSocket.all).toHaveLength(2);

    act(() => { FakeSocket.all[1].refuse(); });
    act(() => { vi.advanceTimersByTime(1999); });
    expect(FakeSocket.all).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(1); });
    expect(FakeSocket.all).toHaveLength(3);
  });

  it('starts again from 1 s once a connection opened', () => {
    mountAutoConnectingShell();
    act(() => { FakeSocket.all[0].refuse(); });
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => { FakeSocket.all[1].refuse(); });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(FakeSocket.all).toHaveLength(3);

    act(() => { FakeSocket.all[2].readyState = 1; FakeSocket.all[2].onopen?.(); });
    act(() => { FakeSocket.all[2].refuse(); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(FakeSocket.all).toHaveLength(4);
  });
});
