import assert from 'node:assert/strict';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import NotificationsSettingsTab from '@/modules/settings/tabs/NotificationsSettingsTab';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type * as ApiModule from '@/shared/api';
import type { NotificationPreferencesState } from '@/shared/types';

/**
 * The "Terminal permission alerts" switch mirrors whether the CloudCLI hooks are
 * installed in Claude Code's settings.json, and installs or removes them.
 */

const hooks = vi.hoisted(() => ({ status: vi.fn(), install: vi.fn(), uninstall: vi.fn() }));

vi.mock('@/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: { claudeHooks: hooks },
}));

// The webhook card loads its own state over the network; it is not under test here.
vi.mock('@/modules/settings/tabs/NotificationWebhookCard', () => ({ default: () => null }));

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  hooks.status.mockReset();
  hooks.install.mockReset();
  hooks.uninstall.mockReset();
});

const preferences: NotificationPreferencesState = {
  channels: { inApp: false, webPush: false, desktop: false, sound: false, phone: false },
  events: { actionRequired: true, stop: true, error: true },
};

const renderTab = () =>
  render(
    <UiPreferencesProvider>
      <NotificationsSettingsTab
        notificationPreferences={preferences}
        onNotificationPreferencesChange={() => {}}
        pushPermission="default"
        isPushSubscribed={false}
        isPushLoading={false}
        onEnablePush={() => {}}
        onDisablePush={() => {}}
      />
    </UiPreferencesProvider>,
  );

const toggle = () => screen.getByRole('switch', { name: 'Terminal permission alerts' });

const settled = async (checked: boolean) => {
  await waitFor(() => {
    assert.equal((toggle() as HTMLButtonElement).disabled, false);
    assert.equal(toggle().getAttribute('aria-checked'), String(checked));
  });
};

test('shows the switch off when the hooks are not installed', async () => {
  hooks.status.mockReturnValue(reply({ installed: false }));
  renderTab();
  await settled(false);
});

test('turning it on installs the hooks and shows it on', async () => {
  hooks.status.mockReturnValue(reply({ installed: false }));
  hooks.install.mockReturnValue(reply({ installed: true }));
  renderTab();
  await settled(false);

  fireEvent.click(toggle());

  await settled(true);
  assert.equal(hooks.install.mock.calls.length, 1);
  assert.equal(hooks.uninstall.mock.calls.length, 0);
});

test('turning it off when installed removes the hooks', async () => {
  hooks.status.mockReturnValue(reply({ installed: true }));
  hooks.uninstall.mockReturnValue(reply({ installed: false }));
  renderTab();
  await settled(true);

  fireEvent.click(toggle());

  await settled(false);
  assert.equal(hooks.uninstall.mock.calls.length, 1);
  assert.equal(hooks.install.mock.calls.length, 0);
});

test('the switch is disabled while a request runs', async () => {
  hooks.status.mockReturnValue(reply({ installed: false }));
  let finish: (response: Response) => void = () => {};
  hooks.install.mockReturnValue(new Promise<Response>((resolve) => (finish = resolve)));
  renderTab();
  await settled(false);

  fireEvent.click(toggle());

  await waitFor(() => assert.equal((toggle() as HTMLButtonElement).disabled, true));
  finish(new Response(JSON.stringify({ installed: true }), { status: 200 }));
  await settled(true);
});

test('an install error is shown and the switch stays off', async () => {
  hooks.status.mockReturnValue(reply({ installed: false }));
  hooks.install.mockReturnValue(reply({ error: 'settings.json is not valid JSON' }, 400));
  renderTab();
  await settled(false);

  fireEvent.click(toggle());

  await screen.findByText('settings.json is not valid JSON');
  await settled(false);
});
