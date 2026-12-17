import { useCallback, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePhoneShare } from '@/modules/project-workspace/hooks/usePhoneShare';
import { api } from '@/shared/api';
import { offerSharedFiles } from '@/shared/sharedFiles';
import { Button, Command, CommandEmpty, CommandInput, CommandItem, CommandList, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { RecentConversationListItem } from '@/shared/types';

type SharePhotosDialogProps = {
  activeSessionId: string | null;
  /** Opens the session, whose composer then holds the photos. */
  onChoose: (sessionId: string) => void;
};

/** Rendered by ProjectEffects: asks which session the photos shared with the Android app are for. Nothing is sent. */
export default function SharePhotosDialog({ activeSessionId, onChoose }: SharePhotosDialogProps) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<File[]>([]);
  const [sessions, setSessions] = useState<RecentConversationListItem[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);

  const load = useCallback(async () => {
    setHasFailed(false);
    try {
      const response = await api.recentConversations({ limit: 100 });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setSessions((await response.json()).data.conversations);
    } catch {
      setHasFailed(true);
    }
  }, []);
  usePhoneShare((shared) => {
    setFiles((previous) => [...previous, ...shared]);
    setSessions(null);
    void load();
  });

  const choose = (sessionId: string) => {
    offerSharedFiles(sessionId, files);
    setFiles([]);
    onChoose(sessionId);
  };

  return (
    <Dialog open={files.length > 0} onOpenChange={(isOpen) => { if (!isOpen) setFiles([]); }}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-xl overflow-hidden p-0">
        <DialogTitle className="not-sr-only px-4 pb-1 pt-4 text-base font-semibold">{t('sharePhotos.title', { count: files.length })}</DialogTitle>
        {hasFailed && (
          <div role="alert" className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
            <span>{t('sharePhotos.failed')}</span>
            <Button variant="outline" onClick={() => void load()}>{t('buttons.retry')}</Button>
          </div>
        )}
        {sessions && (
          <Command label={t('sharePhotos.search')}>
            <CommandInput placeholder={t('sharePhotos.search')} />
            <CommandList className="max-h-[55dvh]">
              <CommandEmpty>{t('commandPalette.noResults')}</CommandEmpty>
              {sessions.map((session) => (
                <CommandItem
                  key={session.sessionId}
                  value={`${session.sessionTitle} ${session.projectDisplayName} ${session.sessionId}`}
                  className="min-h-12 px-4"
                  onSelect={() => choose(session.sessionId)}
                >
                  <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{session.sessionTitle}</span>
                    <span className="truncate text-xs text-muted-foreground">{session.projectDisplayName}</span>
                  </span>
                  {session.sessionId === activeSessionId && <span className="text-xs text-muted-foreground">{t('sharePhotos.open')}</span>}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        )}
      </DialogContent>
    </Dialog>
  );
}
