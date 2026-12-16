import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

import { useRemoteAccess } from '@/modules/settings/hooks/useRemoteAccess';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsSection from '@/modules/settings/SettingsSection';
import { Button } from '@/shared/ui';
import type { RemoteAccessStatus } from '@/shared/types';
import { cn, copyTextToClipboard } from '@/shared/utils';

const DOWNLOAD_URL = 'https://tailscale.com/download';

/** The step each state is waiting on; `on` is past the last one. */
const STEP_BY_STATE: Record<RemoteAccessStatus['state'], number> = {
  'not-installed': 1, 'signed-out': 2, 'needs-approval': 2, stopped: 2, off: 3, on: 4,
};

function ExternalPage({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
      {children}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
    </a>
  );
}

function Step({ number, current, title, children }: { number: number; current: number; title: string; children?: ReactNode }) {
  const isDone = number < current;
  return (
    <li className={cn('flex gap-3 px-4 py-4', number > current && 'opacity-50')} aria-current={number === current ? 'step' : undefined}>
      <span
        className={cn(
          'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          isDone ? 'bg-green-600 text-white' : 'bg-muted text-foreground',
        )}
      >
        {isDone ? <Check className="h-3.5 w-3.5" aria-hidden /> : number}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="text-sm font-medium text-foreground">{title}</div>
        {number === current && children}
      </div>
    </li>
  );
}

/** Rendered by Settings for the "remote" tab: takes this computer, one step at a time, to an address the phone reaches from anywhere. */
export default function RemoteAccessSettingsTab() {
  const { t } = useTranslation('settings');
  const { status, pending, error, act } = useRemoteAccess();
  // The address was just copied: the button says so for a moment.
  const [isCopied, setIsCopied] = useState(false);

  const copyAddress = async (url: string) => {
    if (!(await copyTextToClipboard(url))) return;
    setIsCopied(true);
    window.setTimeout(() => setIsCopied(false), 2000);
  };
  const hint = (key: string) => <p className="text-sm text-muted-foreground">{t(`remote.${key}`)}</p>;
  const step = status ? STEP_BY_STATE[status.state] : 0;

  return (
    <SettingsSection title={t('remote.title')} description={t('remote.description')}>
      {error && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!status ? !error && hint('loading') : (
        <SettingsCard>
          <ol className="divide-y divide-border">
            <Step number={1} current={step} title={t('remote.install.title')}>
              {hint(status.isInstalling ? 'install.running' : status.hasInstallFailed ? 'install.failed' : 'install.hint')}
              <div className="flex flex-wrap items-center gap-4">
                {status.canInstall && (
                  <Button size="sm" disabled={status.isInstalling || pending !== null} onClick={() => { void act('install'); }}>
                    {t('remote.install.action')}
                  </Button>
                )}
                {!status.isInstalling && <ExternalPage href={DOWNLOAD_URL}>{t('remote.install.download')}</ExternalPage>}
              </div>
            </Step>

            <Step number={2} current={step} title={t('remote.connect.title')}>
              {hint(status.state === 'needs-approval' ? 'connect.approval' : status.state === 'stopped' ? 'connect.stopped' : 'connect.hint')}
              {status.actionUrl
                ? <ExternalPage href={status.actionUrl}>{t('remote.openPage')}</ExternalPage>
                : (
                  <Button size="sm" disabled={pending !== null} onClick={() => { void act('connect'); }}>
                    {t('remote.connect.action')}
                  </Button>
                )}
            </Step>

            <Step number={3} current={step} title={t('remote.share.title')}>
              {hint(status.actionUrl ? 'share.consent' : 'share.hint')}
              {status.actionUrl && <div><ExternalPage href={status.actionUrl}>{t('remote.openPage')}</ExternalPage></div>}
              <Button size="sm" variant={status.actionUrl ? 'outline' : 'default'} disabled={pending !== null} onClick={() => { void act('enable'); }}>
                {t(status.actionUrl ? 'remote.share.retry' : 'remote.share.action')}
              </Button>
            </Step>

            <Step number={4} current={step} title={t('remote.phone.title')}>
              {status.url && (
                <>
                  {hint('phone.hint')}
                  <div className="flex flex-wrap items-center gap-4">
                    {/* White in the dark theme too: cameras need the light margin. */}
                    <div className="rounded-lg bg-white p-3">
                      <QRCodeSVG value={status.url} size={176} title={t('remote.phone.qr')} />
                    </div>
                    <div className="min-w-0 space-y-3">
                      <div className="break-all font-mono text-sm text-foreground">{status.url}</div>
                      <Button size="sm" variant="outline" onClick={() => { void copyAddress(status.url ?? ''); }}>
                        {isCopied ? <Check className="mr-2 h-3.5 w-3.5" aria-hidden /> : <Copy className="mr-2 h-3.5 w-3.5" aria-hidden />}
                        {t(isCopied ? 'remote.phone.copied' : 'remote.phone.copy')}
                      </Button>
                    </div>
                  </div>
                  {hint('phone.note')}
                  <Button size="sm" variant="ghost" disabled={pending !== null} onClick={() => { void act('disable'); }}>
                    {t('remote.phone.disable')}
                  </Button>
                </>
              )}
            </Step>
          </ol>
        </SettingsCard>
      )}
    </SettingsSection>
  );
}
