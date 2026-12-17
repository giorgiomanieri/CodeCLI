import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import NotificationsSettingsTab from '@/modules/settings/tabs/NotificationsSettingsTab';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import { NOTIFICATION_SOUND_IDS, readNotificationSound } from '@/shared/notificationSounds';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

const played = vi.hoisted(() => {
  const frequencies: number[] = [];
  // Before the page's modules load: the player looks for the constructor then.
  const param = () => ({ setValueAtTime: (value: number) => { if (value > 1) frequencies.push(value); }, exponentialRampToValueAtTime: () => {} });
  Object.assign(globalThis.window, {
    AudioContext: class {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator() { return { type: '', frequency: param(), connect() {}, start() {}, stop() {} }; }
      createGain() { return { gain: param(), connect() {} }; }
    },
  });
  return frequencies;
});
vi.mock('@/modules/settings/tabs/NotificationWebhookCard', () => ({ default: () => null }));

beforeEach(async () => {
  localStorage.clear();
  resetUserPreferences();
  played.length = 0;
  await i18n.changeLanguage('it');
});
afterEach(() => resetUserPreferences());

const renderTab = (sound = true) => render(
  <UiPreferencesProvider>
    <NotificationsSettingsTab
      notificationPreferences={{ channels: { inApp: false, webPush: false, desktop: false, sound, phone: false }, events: { actionRequired: true, stop: true, error: true } }}
      onNotificationPreferencesChange={() => {}} pushPermission="default" isPushSubscribed={false} isPushLoading={false}
      onEnablePush={() => {}} onDisablePush={() => {}}
    />
  </UiPreferencesProvider>,
);
const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;

test('the sound chosen is kept and heard at once, and the classic one is the default', () => {
  renderTab();
  expect(screen.getAllByRole('radio')).toHaveLength(NOTIFICATION_SOUND_IDS.length);
  expect(radio('Classico').checked).toBe(true);

  fireEvent.click(radio('Marimba'));
  expect(radio('Marimba').checked).toBe(true);
  expect(readNotificationSound()).toBe('marimba');
  expect(played).toEqual([523, 659, 784]);
});

test('a sound this version does not know falls back to the classic one', () => {
  writeUserPreference('notificationSound', 'toString');
  expect(readNotificationSound()).toBe('chime');
});

test('with Sound off there is nothing to choose', () => {
  renderTab(false);
  expect((radio('Marimba').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
});
