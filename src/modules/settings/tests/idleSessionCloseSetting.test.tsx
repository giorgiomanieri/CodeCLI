import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import NotificationsSettingsTab from '@/modules/settings/tabs/NotificationsSettingsTab';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { NotificationPreferencesState } from '@/shared/types';
import { readUserPreference, resetUserPreferences } from '@/shared/userSettings';

/**
 * "Chiudi le sessioni inattive dopo": Mai (the default) or after 2 hours,
 * stored with the user's preferences on the server, which reads it for the
 * terminals it would otherwise end.
 */

vi.mock('@/modules/settings/tabs/NotificationWebhookCard', () => ({ default: () => null }));

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
});

afterEach(() => {
  resetUserPreferences();
});

const preferences: NotificationPreferencesState = {
  channels: { inApp: false, webPush: false, desktop: false, sound: false, phone: false },
  events: { actionRequired: true, stop: true, error: true },
};

const renderTab = () => render(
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

const select = () => screen.getByRole('combobox', { name: /Close idle sessions after|Chiudi le sessioni inattive dopo/ }) as HTMLSelectElement;

test('the idle close setting offers only Never and After 2 hours, Never by default', () => {
  renderTab();
  assert.equal(select().value, 'never');
  assert.deepEqual([...select().options].map((option) => option.value), ['never', '2h']);
});

test('choosing After 2 hours stores it, and Never stores never again', () => {
  renderTab();
  fireEvent.change(select(), { target: { value: '2h' } });
  assert.equal(readUserPreference('idleSessionClose', 'never'), '2h');
  assert.equal(select().value, '2h');

  fireEvent.change(select(), { target: { value: 'never' } });
  assert.equal(readUserPreference('idleSessionClose', 'never'), 'never');
});
