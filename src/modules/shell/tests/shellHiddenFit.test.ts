import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import React from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { useShellTerminal } from '@/modules/shell/hooks/useShellTerminal';
import { AppearanceProvider } from '@/shared/context/AppearanceContext';
import { ThemeProvider } from '@/shared/context/ThemeContext';
import { TERMINAL_INIT_DELAY_MS } from '@/shared/constants';
import type { Project } from '@/shared/types';

/**
 * The split view can hide the terminal while keeping it mounted and connected.
 * A hidden container measures 0x0, so fitting it would shrink the pty to 0
 * columns. Every fit has to be skipped while the terminal is hidden or has no
 * size, and showing it again has to produce exactly one fit.
 */

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options: Record<string, unknown>;
    cols = 80;
    rows = 24;

    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
    }

    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose() {} };
    }
    getSelection() {
      return '';
    }
    hasSelection() {
      return false;
    }
    clear() {}
    write() {}
    refresh() {}
    dispose() {}
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/addon-clipboard', () => ({ ClipboardAddon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));
vi.mock('@/modules/shell/utils/mobileTerminalSelection', () => ({
  installMobileTerminalSelection: () => ({ dispose() {} }),
}));

const { observers } = vi.hoisted(() => ({ observers: [] as Array<() => void> }));

class ResizeObserverStub {
  constructor(callback: () => void) {
    observers.push(callback);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

class FakeSocket {
  static OPEN = 1;
}

const project = {
  projectId: 'demo',
  name: 'demo',
  displayName: 'demo',
  path: '/tmp/demo',
  fullPath: '/tmp/demo',
} as Project;

const wrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(ThemeProvider, null, React.createElement(AppearanceProvider, null, children));

function mount(initial: { visible: boolean; width: number; height: number }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let size = { width: initial.width, height: initial.height };
  Object.defineProperty(container, 'clientWidth', { get: () => size.width });
  Object.defineProperty(container, 'clientHeight', { get: () => size.height });
  const send = vi.fn();
  // Stable like the real one: a new function each render would rebuild the terminal.
  const closeSocket = () => {};
  const view = renderHook(
    ({ visible }: { visible: boolean }) => {
      const terminalContainerRef = React.useRef<HTMLDivElement>(container);
      const terminalRef = React.useRef<Terminal | null>(null);
      const fitAddonRef = React.useRef<FitAddon | null>(null);
      const wsRef = React.useRef<WebSocket | null>({ readyState: 1, send } as unknown as WebSocket);
      useShellTerminal({
        terminalContainerRef,
        terminalRef,
        fitAddonRef,
        wsRef,
        selectedProject: project,
        minimal: false,
        isRestarting: false,
        closeSocket,
        isVisible: visible,
      });
    },
    { wrapper, initialProps: { visible: initial.visible } },
  );
  const resizes = () => send.mock.calls.filter(([payload]) => JSON.parse(String(payload)).type === 'resize').length;
  return { ...view, resizes, setSize: (width: number, height: number) => { size = { width, height }; } };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('WebSocket', FakeSocket);
  document.body.innerHTML = '';
  observers.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('a hidden terminal sends no resize on init or on a window resize', () => {
  const view = mount({ visible: false, width: 0, height: 0 });

  act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS + 10); });
  act(() => { observers.forEach((callback) => callback()); vi.advanceTimersByTime(200); });

  assert.equal(view.resizes(), 0);
});

test('a visible terminal whose container measures 0x0 sends no resize', () => {
  const view = mount({ visible: true, width: 0, height: 0 });

  act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS + 10); });
  act(() => { observers.forEach((callback) => callback()); vi.advanceTimersByTime(200); });

  assert.equal(view.resizes(), 0);
});

test('a visible terminal with a size still reports it', () => {
  const view = mount({ visible: true, width: 800, height: 600 });

  act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS + 10); });

  assert.equal(view.resizes(), 1);
});

test('showing a hidden terminal fits and reports exactly once', () => {
  const view = mount({ visible: false, width: 0, height: 0 });
  act(() => { vi.advanceTimersByTime(TERMINAL_INIT_DELAY_MS + 10); });
  assert.equal(view.resizes(), 0);

  view.setSize(800, 600);
  view.rerender({ visible: true });
  // The container's own resize observer fires too when it regains a size.
  act(() => { observers.forEach((callback) => callback()); vi.advanceTimersByTime(200); });

  assert.equal(view.resizes(), 1);
});
