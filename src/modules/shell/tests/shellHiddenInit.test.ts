import { act, renderHook } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useShellConnection } from '@/modules/shell/hooks/useShellConnection';
import { TERMINAL_INIT_DELAY_MS } from '@/shared/constants';
import type { Project, ProjectSession } from '@/shared/types';

/**
 * Reloading the page with the shell hidden mounts it in a 0x0 container. The
 * init message must not fit that container and must never carry a 0 size: the
 * pty would start with 0 columns. It falls back to the last sane size or to
 * 120x30, and the first real fit happens when the shell is shown.
 */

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

function connect(options: {
  visible: boolean;
  width: number;
  height: number;
  cols: number;
  rows: number;
}) {
  const fit = vi.fn();
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { get: () => options.width });
  Object.defineProperty(container, 'clientHeight', { get: () => options.height });

  const view = renderHook(() =>
    useShellConnection({
      wsRef: ref<WebSocket | null>(null),
      terminalRef: ref({ write: vi.fn(), cols: options.cols, rows: options.rows } as unknown as Terminal | null),
      fitAddonRef: ref({ fit } as unknown as FitAddon | null),
      terminalContainerRef: ref<HTMLDivElement | null>(container),
      isVisibleRef: ref(options.visible),
      selectedProjectRef: ref<Project | null | undefined>({ fullPath: '/tmp/p', path: '/tmp/p' } as Project),
      selectedSessionRef: ref<ProjectSession | null | undefined>(null),
      initialCommandRef: ref<string | null | undefined>(null),
      isPlainShellRef: ref(false),
      bypassPermissionsRef: ref(false),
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
  act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS + 10); });

  const init = FakeSocket.last!.sent.map((p) => JSON.parse(p)).find((m) => m.type === 'init');
  return { fit, init };
}

describe('shell init while hidden', () => {
  beforeEach(() => {
    FakeSocket.last = null;
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not fit a hidden shell and falls back to 120x30 for a degenerate size', () => {
    const { fit, init } = connect({ visible: false, width: 0, height: 0, cols: 0, rows: 0 });

    expect(fit).not.toHaveBeenCalled();
    expect(init.cols).toBe(120);
    expect(init.rows).toBe(30);
  });

  it('keeps a sane last known size while hidden', () => {
    const { fit, init } = connect({ visible: false, width: 0, height: 0, cols: 90, rows: 40 });

    expect(fit).not.toHaveBeenCalled();
    expect(init.cols).toBe(90);
    expect(init.rows).toBe(40);
  });

  it('treats a visible shell with a 0x0 container as hidden', () => {
    const { fit, init } = connect({ visible: true, width: 0, height: 0, cols: 2, rows: 1 });

    expect(fit).not.toHaveBeenCalled();
    expect(init.cols).toBe(120);
    expect(init.rows).toBe(30);
  });

  it('still fits and reports the real size when visible', () => {
    const { fit, init } = connect({ visible: true, width: 800, height: 600, cols: 100, rows: 33 });

    expect(fit).toHaveBeenCalledTimes(1);
    expect(init.cols).toBe(100);
    expect(init.rows).toBe(33);
  });
});
