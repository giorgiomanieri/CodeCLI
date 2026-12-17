import { useTranslation } from 'react-i18next';
import { Smartphone } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

import { usePairedPhones } from '@/modules/settings/hooks/usePairedPhones';
import { ExternalPage } from '@/modules/settings/tabs/remote-access/RemoteAccessStep';
import type { PairedPhone } from '@/shared/types';
import { Button } from '@/shared/ui';

const APP_URL = 'https://github.com/giorgiomanieri/CodeCLI/releases/latest/download/CodeCLI-Android.apk';
const UNITS = [['day', 86_400], ['hour', 3600], ['minute', 60]] as const;

/** "2 minutes ago" in the interface's language; null for less than a minute. */
function formatAgo(date: string, language: string): string | null {
  const seconds = (Date.now() - Date.parse(date)) / 1000;
  const unit = UNITS.find(([, length]) => seconds >= length);
  return unit ? new Intl.RelativeTimeFormat(language).format(-Math.floor(seconds / unit[1]), unit[0]) : null;
}

/** Rendered by CloudflarePanel: the phones that may connect, and the two codes that add one. */
export default function PairedPhones({ canPair }: { canPair: boolean }) {
  const { t, i18n } = useTranslation('settings');
  const { phones, isBusy, error, pairing, pair, disconnect } = usePairedPhones();

  const describe = (phone: PairedPhone) => {
    const ago = phone.lastSeenAt && formatAgo(phone.lastSeenAt, i18n.language);
    const seen = !phone.lastSeenAt ? t('remote.phones.neverSeen') : ago ? t('remote.phones.seen', { ago }) : t('remote.phones.seenNow');
    return phone.hasNotifications ? seen : `${seen} · ${t('remote.phones.noNotifications')}`;
  };
  const confirmDisconnect = (phone: PairedPhone) => {
    if (window.confirm(t('remote.phones.disconnectConfirm', { name: phone.name }))) void disconnect(phone.id);
  };

  return (
    <div className="space-y-4 pt-2">
      {error && <p role="alert" className="break-words text-sm text-red-600 dark:text-red-400">{error}</p>}
      {phones && phones.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {phones.map((phone) => (
            <li key={phone.id} className="flex items-center gap-3 px-3 py-2.5">
              <Smartphone className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-foreground">{phone.name}</div>
                <div className="text-xs text-muted-foreground">{describe(phone)}</div>
              </div>
              <Button size="sm" variant="ghost" disabled={isBusy} aria-label={t('remote.phones.disconnectName', { name: phone.name })} onClick={() => confirmDisconnect(phone)}>
                {t('remote.phones.disconnect')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {canPair && !pairing && <Button size="sm" onClick={() => { void pair(); }}>{t('remote.phones.pair')}</Button>}
      {canPair && pairing && (
        <ol className="flex flex-wrap gap-6">
          <li className="w-44 space-y-2">
            <div className="text-sm font-medium text-foreground">{t('remote.phones.appTitle')}</div>
            {/* White in the dark theme too: cameras need the light margin. */}
            <div className="rounded-lg bg-white p-3"><QRCodeSVG value={APP_URL} size={152} title={t('remote.phones.appQr')} /></div>
            <p className="text-xs text-muted-foreground">{t('remote.phones.appHint')}</p>
            <ExternalPage href={APP_URL}>{t('remote.phones.appDownload')}</ExternalPage>
          </li>
          <li className="w-44 space-y-2">
            <div className="text-sm font-medium text-foreground">{t('remote.phones.codeTitle')}</div>
            <div className="rounded-lg bg-white p-3"><QRCodeSVG value={pairing.uri} size={152} title={t('remote.phones.codeQr')} /></div>
            <p className="text-xs text-muted-foreground">
              {t('remote.phones.codeHint', { time: `${Math.floor(pairing.secondsLeft / 60)}:${String(pairing.secondsLeft % 60).padStart(2, '0')}` })}
            </p>
          </li>
        </ol>
      )}
      <p className="text-sm text-muted-foreground">{t('remote.phones.note')}</p>
    </div>
  );
}
