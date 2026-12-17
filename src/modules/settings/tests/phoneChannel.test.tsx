import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { normalizeNotificationPreferences } from '@/modules/settings/hooks/useSettingsController';
import NotificationsSettingsTab from '@/modules/settings/tabs/NotificationsSettingsTab';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';

vi.mock('@/modules/settings/hooks/useClaudeTerminalHooks', () => ({ useClaudeTerminalHooks: () => ({ status: null }) }));
beforeEach(() => i18n.changeLanguage('it'));
afterEach(cleanup);

test('saving the notification settings keeps the phone channel', () => {
  const channels = { inApp: true, webPush: false, desktop: false, sound: true };
  expect(normalizeNotificationPreferences({ channels: { ...channels, phone: false } }).channels.phone).toBe(false);
  expect(normalizeNotificationPreferences(null).channels.phone).toBe(true);
});

test('the paired phones have their own switch', () => {
  const onChange = vi.fn();
  render(
    <NotificationsSettingsTab
      notificationPreferences={normalizeNotificationPreferences(null)}
      onNotificationPreferencesChange={onChange}
      pushPermission="default"
      isPushSubscribed={false}
      isPushLoading={false}
      onEnablePush={() => undefined}
      onDisablePush={() => undefined}
    />,
    { wrapper: UiPreferencesProvider },
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Notifica i telefoni collegati' }));
  expect(onChange.mock.calls[0][0].channels.phone).toBe(false);
});
