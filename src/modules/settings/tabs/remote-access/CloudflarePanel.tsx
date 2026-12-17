import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { useCloudflareTunnel } from '@/modules/settings/hooks/useCloudflareTunnel';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsToggle from '@/modules/settings/SettingsToggle';
import PairedPhones from '@/modules/settings/tabs/remote-access/PairedPhones';
import { ExternalPage, RemoteAccessStep } from '@/modules/settings/tabs/remote-access/RemoteAccessStep';
import type { CloudflareTunnelStatus } from '@/shared/types';
import { Button, Input } from '@/shared/ui';

type DesktopStartup = { get(): Promise<boolean>; set(isEnabled: boolean): Promise<boolean> };

const DOWNLOAD_URL = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/';

/** The step each state is waiting on; the phones are the last one and stay open. */
const STEP_BY_STATE: Record<CloudflareTunnelStatus['state'], number> = {
  'not-installed': 1, 'signed-out': 2, 'no-address': 3, off: 4, connecting: 4, on: 4,
};

const getDesktopStartup = () => (window as Window & { codecliDesktopStartup?: DesktopStartup }).codecliDesktopStartup;

/** Whether CodeCLI starts with the computer, as in the desktop app's tray menu; only there. */
function StartupRow() {
  const { t } = useTranslation('settings');
  // Null until the desktop app answers, and for good outside of it.
  const [isEnabled, setIsEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    void getDesktopStartup()?.get().then(setIsEnabled, () => undefined);
  }, []);

  if (isEnabled === null) return null;
  return (
    <SettingsRow label={t('remote.cloudflare.startup.title')} description={t('remote.cloudflare.startup.hint')}>
      <SettingsToggle
        checked={isEnabled}
        ariaLabel={t('remote.cloudflare.startup.title')}
        onChange={(next) => { void getDesktopStartup()?.set(next).then(setIsEnabled, () => undefined); }}
      />
    </SettingsRow>
  );
}

/** Rendered by RemoteAccessSettingsTab: takes this computer to an address on the person's own domain, and adds the phones that may use it. */
export default function CloudflarePanel() {
  const { t } = useTranslation('settings');
  const { status, pending, error, act, signIn, createAddress } = useCloudflareTunnel();
  // The name being typed; it stays when Cloudflare refuses it.
  const [hostname, setHostname] = useState('');

  const isWaiting = pending !== null;
  const hint = (key: string) => <p className="text-sm text-muted-foreground">{t(`remote.cloudflare.${key}`)}</p>;
  const submitAddress = (event: FormEvent) => {
    event.preventDefault();
    void createAddress(hostname.trim());
  };
  const remove = () => {
    if (window.confirm(t('remote.cloudflare.removeConfirm', { hostname: status?.hostname }))) void act('remove');
  };
  const step = status ? STEP_BY_STATE[status.state] : 0;

  return (
    <>
      {hint('description')}
      {error && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-red-600 dark:text-red-400">{error}</p>}
      {status?.isRunElsewhere && hint('elsewhere')}
      {!status ? !error && hint('loading') : (
        <SettingsCard divided>
          <ol className="divide-y divide-border">
            <RemoteAccessStep number={1} current={step} title={t('remote.cloudflare.install.title')}>
              {hint(status.isInstalling ? 'install.running' : status.hasInstallFailed ? 'install.failed' : 'install.hint')}
              <div className="flex flex-wrap items-center gap-4">
                {status.canInstall && (
                  <Button size="sm" disabled={status.isInstalling || isWaiting} onClick={() => { void act('install'); }}>
                    {t('remote.cloudflare.install.action')}
                  </Button>
                )}
                {!status.isInstalling && <ExternalPage href={DOWNLOAD_URL}>{t('remote.cloudflare.install.download')}</ExternalPage>}
              </div>
            </RemoteAccessStep>

            <RemoteAccessStep number={2} current={step} title={t('remote.cloudflare.signIn.title')}>
              {hint('signIn.hint')}
              <div className="flex flex-wrap items-center gap-4">
                {status.actionUrl && <ExternalPage href={status.actionUrl}>{t('remote.cloudflare.openPage')}</ExternalPage>}
                <Button size="sm" variant={status.actionUrl ? 'ghost' : 'default'} disabled={isWaiting} onClick={() => { void signIn(false); }}>
                  {t(status.actionUrl ? 'remote.cloudflare.signIn.again' : 'remote.cloudflare.signIn.action')}
                </Button>
              </div>
            </RemoteAccessStep>

            <RemoteAccessStep number={3} current={step} title={t('remote.cloudflare.address.title')}>
              {hint('address.hint')}
              <form className="flex flex-wrap items-center gap-3" onSubmit={submitAddress}>
                <Input
                  className="max-w-xs"
                  aria-label={t('remote.cloudflare.address.label')}
                  placeholder={t('remote.cloudflare.address.placeholder')}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  value={hostname}
                  onChange={(event) => setHostname(event.target.value)}
                />
                <Button size="sm" type="submit" disabled={isWaiting || !hostname.trim()}>
                  {t(pending === 'createAddress' ? 'remote.cloudflare.address.running' : 'remote.cloudflare.address.action')}
                </Button>
              </form>
              <Button size="sm" variant="ghost" disabled={isWaiting} onClick={() => { void signIn(true); }}>
                {t('remote.cloudflare.address.otherDomain')}
              </Button>
            </RemoteAccessStep>

            <RemoteAccessStep number={4} current={step} title={t('remote.cloudflare.phones.title')}>
              <div className="break-all font-mono text-sm text-foreground">{status.hostname}</div>
              {status.state === 'off' ? (
                <>
                  {hint('off')}
                  <Button size="sm" disabled={isWaiting} onClick={() => { void act('enable'); }}>{t('remote.cloudflare.enable')}</Button>
                </>
              ) : (
                <>
                  {hint(status.state)}
                  {status.lastError && <p className="break-words font-mono text-xs text-muted-foreground">{status.lastError}</p>}
                </>
              )}
              <PairedPhones canPair={status.state !== 'off'} />
            </RemoteAccessStep>
          </ol>
          {status.hostname && (
            <>
              <StartupRow />
              <div className="flex flex-wrap items-center gap-3 px-4 py-4">
                {status.state !== 'off' && (
                  <Button size="sm" variant="outline" disabled={isWaiting} onClick={() => { void act('disable'); }}>{t('remote.cloudflare.disable')}</Button>
                )}
                <Button size="sm" variant="ghost" disabled={isWaiting} onClick={remove}>{t('remote.cloudflare.remove')}</Button>
              </div>
            </>
          )}
        </SettingsCard>
      )}
    </>
  );
}
