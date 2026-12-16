import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsToggle from '@/modules/settings/SettingsToggle';

type ChromeTasksState = { data: { enabled: boolean } };

/** Rendered by BrowserUseSettingsTab: whether Claude may hand tasks to a helper that works in the person's own Chrome. */
export default function ChromeTasksSetting() {
  const { t } = useTranslation('settings');
  // The server's choice; null until it answered, when the switch must not claim either.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  // Locks the switch while a change is saved, so two cannot cross.
  const [isSaving, setIsSaving] = useState(false);
  // Says that what the switch shows could not be read or saved.
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const body = await readApiJson<ChromeTasksState>(await api.chromeTasks.list());
        if (!cancelled) setEnabled(body.data.enabled);
      } catch {
        if (!cancelled) setHasFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (next: boolean) => {
    setIsSaving(true);
    setHasFailed(false);
    try {
      const body = await readApiJson<ChromeTasksState>(await api.chromeTasks.saveSettings({ enabled: next }));
      setEnabled(body.data.enabled);
    } catch {
      setHasFailed(true);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SettingsCard divided>
      <SettingsRow label={t('browserUseSettings.chromeLabel')} description={t('browserUseSettings.chromeDescription')}>
        <SettingsToggle
          checked={enabled === true}
          onChange={(value) => void save(value)}
          ariaLabel={t('browserUseSettings.chromeLabel')}
          disabled={enabled === null || isSaving}
        />
      </SettingsRow>
      {hasFailed && <p role="alert" className="px-4 py-3 text-sm text-destructive">{t('browserUseSettings.chromeFailed')}</p>}
    </SettingsCard>
  );
}
