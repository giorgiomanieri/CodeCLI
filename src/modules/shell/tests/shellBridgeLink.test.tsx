import { act, renderHook } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useShellBridgeLink } from '@/modules/shell/hooks/useShellBridgeLink';
import { useShellConnection } from '@/modules/shell/hooks/useShellConnection';
import { createShellInputBridge as createRealShellInputBridge } from '@/modules/project-workspace/hooks/useShellInputBridge';
import { TERMINAL_INIT_DELAY_MS } from '@/shared/constants';
import type { Project, ProjectSession, ShellInputBridge } from '@/shared/types';

/**
 * The chat composer brings a gone terminal back through the bridge: a closed
 * socket is reconnected, an open socket whose pty ended is dropped so the
 * auto-connect opens a new one, and either way the init carries hasSession so
 * the server runs `claude --resume`. The bridge counts as ready only once the
 * pty is live (first output).
 */

vi.mock('@/modules/shell/utils/socket', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getShellWebSocketUrl: () => 'ws://localhost/shell',
}));

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];

  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  listeners = new Set<(event: { data: string }) => void>();

  constructor() {
    FakeSocket.all.push(this);
  }

  send(payload: string) {
    this.sent.push(payload);
  }

  close() {
    this.readyState = 3;
  }

  addEventListener(type: string, listener: (event: { data: string }) => void) {
    if (type === 'message') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: { data: string }) => void) {
    if (type === 'message') this.listeners.delete(listener);
  }

  /** A frame from the server, seen by the connection and by any listener. */
  receive(message: unknown) {
    const event = { data: JSON.stringify(message) };
    this.onmessage?.(event);
    this.listeners.forEach((listener) => listener(event));
  }

  inputs() {
    return this.sent.map((p) => JSON.parse(p)).filter((m) => m.type === 'input');
  }

  inits() {
    return this.sent.map((p) => JSON.parse(p)).filter((m) => m.type === 'init');
  }
}

/** The bridge's contract in miniature (the real one has its own tests, in another module). */
function createShellInputBridge(): ShellInputBridge {
  let sender: ((data: string) => boolean) | null = null;
  let deliverer: ((data: string) => Promise<unknown>) | null = null;
  let resume: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    attach(next, nextDeliverer) {
      sender = next;
      deliverer = nextDeliverer ?? null;
      notify();
      return () => {
        if (sender === next) {
          sender = null;
          deliverer = null;
          notify();
        }
      };
    },
    send: (data) => (sender ? sender(data) : false),
    async deliver(data) {
      const current = sender;
      if (!current || !deliverer) return false;
      const answer = await deliverer(data);
      const delivered = answer === true || answer === 'delivered';
      // A refusal detaches the terminal, as the real bridge does.
      if (!delivered && sender === current) {
        sender = null;
        deliverer = null;
        notify();
      }
      return delivered;
    },
    isReady: () => sender !== null,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setResumeHandler(handler) {
      resume = handler;
      return () => { resume = null; };
    },
    ensureReady() {
      if (sender) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const onChange = () => {
          if (sender) {
            listeners.delete(onChange);
            resolve(true);
          }
        };
        listeners.add(onChange);
        resume?.();
      });
    },
  };
}

const ref = <T,>(value: T): MutableRefObject<T> => ({ current: value });

function mount(bridge: ShellInputBridge = createShellInputBridge()) {
  const wsRef = ref<WebSocket | null>(null);
  const view = renderHook(() => {
    const connection = useShellConnection({
      wsRef,
      terminalRef: ref({ write: vi.fn(), cols: 100, rows: 30 } as unknown as Terminal | null),
      fitAddonRef: ref({ fit: vi.fn() } as unknown as FitAddon | null),
      selectedProjectRef: ref<Project | null | undefined>({ fullPath: '/tmp/p', path: '/tmp/p' } as Project),
      selectedSessionRef: ref<ProjectSession | null | undefined>({ id: 's1', __provider: 'claude' } as ProjectSession),
      initialCommandRef: ref<string | null | undefined>(null),
      isPlainShellRef: ref(false),
      bypassPermissionsRef: ref(false),
      isDarkModeRef: ref(true),
      onProcessCompleteRef: ref<((exitCode: number) => void) | null | undefined>(null),
      role: 'bridge',
      isInitialized: true,
      autoConnect: true,
      closeSocket: () => { wsRef.current?.close(); },
      clearTerminalScreen: vi.fn(),
    });
    useShellBridgeLink({ inputBridge: bridge, wsRef, ...connection });
    return connection;
  });
  return { bridge, view };
}

const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

const openSocket = () => {
  act(() => { latest().onopen?.(); });
  act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS + 10); });
};

const output = (data = 'hello') => {
  act(() => { latest().onmessage?.({ data: JSON.stringify({ type: 'output', data }) }); });
};

describe('shell bridge link', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is ready only after the first output, not when the socket opens', () => {
    const { bridge } = mount();
    openSocket();
    expect(bridge.isReady()).toBe(false);

    output();
    expect(bridge.isReady()).toBe(true);
  });

  it('reconnects a closed socket with hasSession and resolves ensureReady on first output', async () => {
    const { bridge } = mount();
    openSocket();
    output();
    const socketsBefore = FakeSocket.all.length;
    act(() => { latest().onclose?.(); });
    expect(bridge.isReady()).toBe(false);

    let result: boolean | null = null;
    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = bridge.ensureReady().then((ready) => { result = ready; return ready; }); });
    // One new socket in all: the reconnect, not a second one from ensureReady.
    expect(FakeSocket.all.length).toBe(socketsBefore + 1);
    openSocket();
    expect(latest().inits()).toHaveLength(1);
    expect(latest().inits()[0].hasSession).toBe(true);
    expect(latest().inits()[0].sessionId).toBe('s1');
    await Promise.resolve();
    expect(result).toBeNull();

    output();
    await act(async () => { await pending; });
    expect(result).toBe(true);
  });

  it('drops an open socket whose pty ended and the auto-connect sends init again', async () => {
    const { bridge } = mount();
    openSocket();
    output();
    const first = latest();
    expect(first.inits()).toHaveLength(1);
    act(() => { first.onmessage?.({ data: JSON.stringify({ type: 'output', data: 'Process exited with code 0' }) }); });
    expect(bridge.isReady()).toBe(false);

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = bridge.ensureReady(); });
    expect(first.readyState).toBe(3);
    expect(FakeSocket.all.length).toBe(2);

    openSocket();
    expect(latest()).not.toBe(first);
    expect(latest().inits()).toHaveLength(1);
    expect(latest().inits()[0].hasSession).toBe(true);

    output();
    await act(async () => { expect(await pending).toBe(true); });
  });

  it('delivers with an id and resolves on the matching ack', async () => {
    const { bridge } = mount();
    openSocket();
    output();

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = bridge.deliver!('ciao'); });
    const [input] = latest().inputs();
    expect(input.data).toBe('ciao');
    expect(typeof input.id).toBe('string');
    act(() => { latest().receive({ type: 'input_ack', id: 'someone-else' }); });
    act(() => { latest().receive({ type: 'input_ack', id: input.id }); });
    await act(async () => { expect(await pending).toBe(true); });
    expect(bridge.isReady()).toBe(true);
  });

  it('a write refused before the exit notice arrives resumes the session and the retry is delivered', async () => {
    const { bridge } = mount();
    openSocket();
    output();
    const first = latest();

    let pending: Promise<boolean> = Promise.resolve(true);
    act(() => { pending = bridge.deliver!('ciao'); });
    act(() => { first.receive({ type: 'input_error', id: first.inputs()[0].id }); });
    await act(async () => { expect(await pending).toBe(false); });
    expect(bridge.isReady()).toBe(false);

    let resumed: Promise<boolean> = Promise.resolve(false);
    act(() => { resumed = bridge.ensureReady(); });
    expect(first.readyState).toBe(3);
    openSocket();
    expect(latest()).not.toBe(first);
    expect(latest().inits()[0].hasSession).toBe(true);
    output();
    await act(async () => { expect(await resumed).toBe(true); });

    act(() => { pending = bridge.deliver!('ciao'); });
    act(() => { latest().receive({ type: 'input_ack', id: latest().inputs()[0].id }); });
    await act(async () => { expect(await pending).toBe(true); });
  });

  it('does nothing while a connection is being made', () => {
    const { bridge } = mount();
    // The socket exists but has not opened: still connecting.
    const count = FakeSocket.all.length;
    expect(count).toBe(1);

    act(() => { void bridge.ensureReady(50); });

    expect(FakeSocket.all.length).toBe(count);
    expect(latest().readyState).toBe(1);
  });
});

describe('shell bridge delivery outcomes', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a write refused because the TUI shows a dialog says so and keeps the terminal attached', async () => {
    const { bridge } = mount(createRealShellInputBridge());
    openSocket();
    output();

    let pending: Promise<string> = Promise.resolve('');
    act(() => { pending = bridge.deliverWithOutcome!('ciao'); });
    act(() => { latest().receive({ type: 'input_error', id: latest().inputs()[0].id, reason: 'tui-dialog' }); });
    await act(async () => { expect(await pending).toBe('tui-dialog'); });
    expect(bridge.isReady()).toBe(true);
  });

  it('a write with no answer in time is unknown, not refused: the same terminal stays attached', async () => {
    const { bridge } = mount(createRealShellInputBridge());
    openSocket();
    output();

    let pending: Promise<string> = Promise.resolve('');
    act(() => { pending = bridge.deliverWithOutcome!('ciao'); });
    act(() => { vi.advanceTimersByTime(10_000); });
    await act(async () => { expect(await pending).toBe('unknown'); });
    expect(bridge.isReady()).toBe(true);
  });

  it('a plain refusal is refused and detaches the terminal', async () => {
    const { bridge } = mount(createRealShellInputBridge());
    openSocket();
    output();

    let pending: Promise<string> = Promise.resolve('');
    act(() => { pending = bridge.deliverWithOutcome!('ciao'); });
    act(() => { latest().receive({ type: 'input_error', id: latest().inputs()[0].id }); });
    await act(async () => { expect(await pending).toBe('refused'); });
    expect(bridge.isReady()).toBe(false);
  });
});
