import assert from 'node:assert/strict';

import { render, screen } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import SettingsSidebar from '@/modules/settings/SettingsSidebar';
import { SETTINGS_MAIN_TABS } from '@/shared/constants';

/** Git and tasks are no longer settings sections; everything else still is. */

beforeEach(async () => {
  await i18n.changeLanguage('en');
});

test('settingsHasNoGitOrTasks', () => {
  render(<SettingsSidebar activeTab="agents" onChange={() => undefined} />);

  // The sidebar renders each entry twice: the desktop list and the mobile pill bar.
  const names = screen.getAllByRole('button').map((button) => button.textContent?.trim());
  for (const hidden of ['Git', 'Tasks']) {
    assert.ok(!names.includes(hidden), `no "${hidden}" entry`);
  }
  assert.deepEqual(
    SETTINGS_MAIN_TABS.map((tab) => tab.id).filter((id) => (id as string) === 'git' || (id as string) === 'tasks'),
    [],
    'the command palette lists no git or tasks settings either',
  );
});

test('mcpAndPluginsSettingsStillReachable', () => {
  const onChange = vi.fn();
  render(<SettingsSidebar activeTab="appearance" onChange={onChange} />);

  const names = screen.getAllByRole('button').map((button) => button.textContent?.trim());
  for (const kept of ['Agents', 'Appearance', 'API & Tokens', 'Voice', 'Browser', 'Notifications', 'Plugins', 'About']) {
    assert.ok(names.includes(kept), `"${kept}" is still there`);
  }
  // MCP servers live inside the Agents section.
  assert.ok(SETTINGS_MAIN_TABS.some((tab) => tab.id === 'agents'));
  assert.ok(SETTINGS_MAIN_TABS.some((tab) => tab.id === 'plugins'));
});
