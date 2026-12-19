import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isThisComputer, revealInFileManager } from '@/modules/chat';
import { copyTextToClipboard } from '@/shared/utils';

const NOTICE_DURATION_MS = 2500;

/**
 * Opens a file or folder reference clicked in the chat (message links, tool
 * cards): on the computer the server runs on, its folder opens in the file
 * manager, with a file selected in it. Elsewhere, or when the path is not on
 * this computer, its path is copied instead. `notice` is the short message to
 * show: "path copied", or the path itself when the clipboard is unavailable
 * (e.g. a phone on plain http), so it can still be read and copied by hand.
 */
export function useCopyPathNotice(projectId: string | null) {
  const { t } = useTranslation('common');
  const [notice, setNotice] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const copyPath = useCallback((path: string) => {
    void copyTextToClipboard(path).then((copied) => {
      setNotice(copied
        ? t('mainContent.pathCopied', { defaultValue: 'Percorso copiato' })
        : t('mainContent.pathFallback', { path, defaultValue: 'Percorso: {{path}}' }));
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
    });
  }, [t]);

  const openPath = useCallback((path: string) => {
    if (!isThisComputer()) {
      copyPath(path);
      return;
    }
    void revealInFileManager(path, projectId).then((opened) => {
      if (!opened) copyPath(path);
    });
  }, [copyPath, projectId]);

  return { notice, openPath };
}
