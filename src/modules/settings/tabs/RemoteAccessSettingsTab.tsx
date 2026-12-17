import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import SettingsSection from '@/modules/settings/SettingsSection';
import CloudflarePanel from '@/modules/settings/tabs/remote-access/CloudflarePanel';
import TailscalePanel from '@/modules/settings/tabs/remote-access/TailscalePanel';
import { api, readApiJson } from '@/shared/api';
import { isAndroidApp } from '@/shared/authToken';
import type { CloudflareTunnelStatus } from '@/shared/types';
import { Pill, PillBar } from '@/shared/ui';

const WAYS = ['tailscale', 'cloudflare'] as const;

/** Rendered by Settings for the "remote" tab: the two ways to reach this computer from outside. */
export default function RemoteAccessSettingsTab() {
  const { t } = useTranslation('settings');
  // The way shown: the one in use, until the person picks. Null until the server says which it is.
  const [way, setWay] = useState<(typeof WAYS)[number] | null>(null);
  const isManagedElsewhere = isAndroidApp();

  useEffect(() => {
    if (isManagedElsewhere) return;
    void (async () => {
      const hasAddress = await api.cloudflareTunnel.status()
        .then((response) => readApiJson<{ data: CloudflareTunnelStatus }>(response))
        .then(({ data }) => Boolean(data.hostname), () => false);
      setWay((current) => current ?? (hasAddress ? 'cloudflare' : 'tailscale'));
    })();
  }, [isManagedElsewhere]);

  return (
    <SettingsSection title={t('remote.title')}>
      {isManagedElsewhere ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('remote.onlyOnComputer')}</p>
          {/* The app opens its own settings at this address: connection, notifications and lock. */}
          <a href="codecli://settings" className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">{t('remote.appSettings')}</a>
        </div>
      ) : (
        <>
          <PillBar role="group" aria-label={t('remote.title')}>
            {WAYS.map((name) => (
              <Pill key={name} isActive={name === way} aria-pressed={name === way} onClick={() => setWay(name)}>
                {name === 'tailscale' ? 'Tailscale' : 'Cloudflare'}
              </Pill>
            ))}
          </PillBar>
          {way === 'tailscale' && <TailscalePanel />}
          {way === 'cloudflare' && <CloudflarePanel />}
        </>
      )}
    </SettingsSection>
  );
}
