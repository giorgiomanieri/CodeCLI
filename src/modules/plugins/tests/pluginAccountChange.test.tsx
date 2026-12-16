import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import PluginTabContent from '@/modules/plugins/PluginTabContent';
import { PROVIDER_ACCOUNTS_CHANGED_EVENT } from '@/shared/constants';

const { asset } = vi.hoisted(() => ({ asset: vi.fn(async (_name: string) => ({ ok: false, status: 500 })) }));
vi.mock('@/shared/api', () => ({ api: { plugins: { asset, rpc: vi.fn() } } }));
vi.mock('@/shared/context/ThemeContext', () => ({ useTheme: () => ({ isDarkMode: false }) }));
vi.mock('@/modules/plugins/usePluginProjectActions', () => ({ usePluginProjectActions: () => null, usePluginSessionActions: () => null }));
vi.mock('@/modules/plugins/context/PluginsContext', () => {
  const plugins = ['claude-usage', 'terminal'].map((name) => ({ name, enabled: true, entry: 'index.js' }));
  return { usePlugins: () => ({ plugins }) };
});

beforeEach(() => {
  asset.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

// A terminal, or any other plugin, would lose what it is showing.
test.each([['claude-usage', 2], ['terminal', 1]])('after a change of account the tab of %s has loaded %i times', async (name, loads) => {
  render(<PluginTabContent pluginName={name} selectedProject={null} selectedSession={null} />);
  await waitFor(() => expect(asset).toHaveBeenCalledTimes(1));
  await act(async () => { window.dispatchEvent(new Event(PROVIDER_ACCOUNTS_CHANGED_EVENT)); });
  expect(asset).toHaveBeenCalledTimes(loads);
});
