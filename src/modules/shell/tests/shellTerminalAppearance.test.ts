import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import React from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { useShellTerminal } from '@/modules/shell/hooks/useShellTerminal';
import { getTerminalTheme } from '@/modules/shell/utils/terminalColors';
import { AppearanceProvider, useAppearance } from '@/shared/context/AppearanceContext';
import { ThemeProvider } from '@/shared/context/ThemeContext';
import type { Project } from '@/shared/types';
import { resetUserPreferences } from '@/shared/userSettings';

/**
 * The terminal takes its font and colours from the appearance preferences: it
 * opens with them, and a change made while it is open is applied to the running
 * xterm and followed by a fit, so the columns are recomputed without a reload.
 */

type FakeTerminal = {
  options: { fontFamily?: string; fontSize?: number; theme?: Record<string, unknown> };
};

const { terminals, fit } = vi.hoisted(() => ({
  terminals: [] as FakeTerminal[],
  fit: vi.fn(),
}));

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options: Record<string, unknown>;
    cols = 80;
    rows = 24;

    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      terminals.push(this as unknown as FakeTerminal);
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
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() { fit(); } } }));
vi.mock('@xterm/addon-clipboard', () => ({ ClipboardAddon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));
vi.mock('@/modules/shell/utils/mobileTerminalSelection', () => ({
  installMobileTerminalSelection: () => ({ dispose() {} }),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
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

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  Object.defineProperty(container, 'clientWidth', { get: () => 800 });
  Object.defineProperty(container, 'clientHeight', { get: () => 600 });
  const closeSocket = () => {};

  return renderHook(
    () => {
      const terminalContainerRef = React.useRef<HTMLDivElement>(container);
      const terminalRef = React.useRef<Terminal | null>(null);
      const fitAddonRef = React.useRef<FitAddon | null>(null);
      const wsRef = React.useRef<WebSocket | null>(null);
      useShellTerminal({
        terminalContainerRef,
        terminalRef,
        fitAddonRef,
        wsRef,
        selectedProject: project,
        minimal: false,
        isRestarting: false,
        closeSocket,
      });
      return useAppearance();
    },
    { wrapper },
  );
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  localStorage.clear();
  resetUserPreferences();
  document.documentElement.classList.remove('dark');
  document.body.innerHTML = '';
  terminals.length = 0;
  fit.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('usesTerminalFontFromPrefs', () => {
  const view = mount();

  assert.equal(terminals.length, 1);
  assert.match(String(terminals[0].options.fontFamily), /JetBrains Mono/);
  assert.equal(terminals[0].options.fontSize, view.result.current.prefs.fonts.terminal.size);

  act(() => {
    view.result.current.setPrefs({
      fonts: { ...view.result.current.prefs.fonts, terminal: { family: 'Consolas', size: 18 } },
    });
  });
  assert.match(String(terminals[0].options.fontFamily), /Consolas/);
  assert.equal(terminals[0].options.fontSize, 18);

  // The per-device scale multiplies the size, so a phone can differ from the PC.
  act(() => { view.result.current.setDeviceFontScale(1.2); });
  assert.equal(terminals[0].options.fontSize, 21.6);
  assert.equal(terminals.length, 1, 'the terminal is not rebuilt');
});

test('changingFontRefits', () => {
  const view = mount();
  fit.mockClear();

  act(() => {
    view.result.current.setPrefs({
      fonts: { ...view.result.current.prefs.fonts, terminal: { family: 'IBM Plex Mono', size: 20 } },
    });
  });

  assert.equal(terminals.length, 1);
  assert.ok(fit.mock.calls.length >= 1, 'fit() runs after the font changes');
});

test('changing palette repaints the open terminal', () => {
  const view = mount();

  act(() => { view.result.current.setPrefs({ palette: 'notte' }); });

  assert.deepEqual(terminals[0].options.theme, getTerminalTheme('notte', false));
});

test('avorioMatchesPreviousColors', () => {
  const dark = getTerminalTheme('avorio', true);
  assert.equal(dark.background, '#1e1e1e');
  assert.equal(dark.foreground, '#d4d4d4');
  assert.equal(dark.red, '#cd3131');
  assert.equal(dark.extendedAnsi?.length, 16);

  const light = getTerminalTheme('avorio', false);
  assert.equal(light.background, '#ffffff');
  assert.equal(light.foreground, '#1f2328');
  assert.equal(light.yellow, '#9a6700');
});
