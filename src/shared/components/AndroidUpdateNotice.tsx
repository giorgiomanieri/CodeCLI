import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

import { readAndroidVersionCode } from '@/shared/authToken';
import { ANDROID_APP_URL, MIN_ANDROID_VERSION_CODE } from '@/shared/constants';

/**
 * Used by App, above everything: the Android app is installed by hand, so one
 * left behind is told where the new one is. `minimum` is for the tests.
 */
export default function AndroidUpdateNotice({ minimum = MIN_ANDROID_VERSION_CODE }: { minimum?: number }) {
  const { t } = useTranslation('common');
  // Covers the header, so it can be put away until the next start.
  const [isDismissed, setIsDismissed] = useState(false);
  const versionCode = readAndroidVersionCode();
  if (isDismissed || versionCode === null || versionCode >= minimum) return null;

  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[100] flex items-center gap-3 bg-primary px-4 py-2 text-sm text-primary-foreground shadow-lg">
      <p className="flex-1">
        {t('androidUpdate.text')}{' '}
        <a href={ANDROID_APP_URL} target="_blank" rel="noreferrer" className="font-semibold underline">{t('androidUpdate.download')}</a>
      </p>
      <button type="button" onClick={() => setIsDismissed(true)} aria-label={t('androidUpdate.dismiss')} className="-mr-2 flex size-11 shrink-0 items-center justify-center">
        <X className="size-5" aria-hidden />
      </button>
    </div>
  );
}
