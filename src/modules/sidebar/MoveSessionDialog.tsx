import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiErrorMessage } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { Project } from '@/shared/types';
import type { DraggedSession } from '@/modules/sidebar/utils/sessionDrag';

type MoveSessionDialogProps = { session: DraggedSession; project: Project; onClose: () => void };

/**
 * Asks before a dropped session changes project, because the agent changes
 * folder with it. The lists are refreshed by the server's `projects_changed`.
 * Rendered by SidebarProjectItem for the project it was dropped on.
 */
export default function MoveSessionDialog({ session, project, onClose }: MoveSessionDialogProps) {
  const { t } = useTranslation('sidebar');
  const [isMoving, setIsMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const move = async () => {
    setIsMoving(true);
    setError(null);
    try {
      const response = await api.moveSession(session.sessionId, project.projectId);
      if (response.ok) {
        onClose();
        return;
      }
      setError(readApiErrorMessage(await response.json()) ?? t('moveSession.error'));
    } catch {
      setError(t('moveSession.error'));
    }
    setIsMoving(false);
  };

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && !isMoving) onClose(); }}>
      <DialogContent className="max-w-md p-6">
        <DialogTitle>{t('moveSession.title')}</DialogTitle>
        <div className="space-y-3 text-sm">
          <h3 className="text-lg font-semibold text-foreground">{t('moveSession.title')}</h3>
          <p className="text-foreground [overflow-wrap:anywhere]">{t('moveSession.question', { session: session.name, project: project.displayName })}</p>
          <p className="text-muted-foreground [overflow-wrap:anywhere]">{t('moveSession.detail', { path: project.fullPath })}</p>
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={isMoving}>{t('actions.cancel')}</Button>
          <Button onClick={() => void move()} disabled={isMoving} autoFocus>{t('moveSession.confirm')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
