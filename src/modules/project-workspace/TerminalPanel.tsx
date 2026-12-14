import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { StandaloneShell } from '@/modules/standalone-shell';
import type { Project, ProjectSession } from '@/shared/types';

type TerminalPanelProps = {
  open: boolean;
  onClose: () => void;
  project: Project;
  session: ProjectSession | null;
  /** On mobile the panel covers the chat instead of sitting beside it. */
  isMobile?: boolean;
};

/**
 * Rendered by WorkspaceMain beside the chat (over it on mobile): the session's
 * `claude` seen as a terminal, the emergency view for whatever the chat cannot
 * show. It is a second client of the same shared pty the hidden bridge Shell
 * writes to, so it is mounted only while open and closing it loses nothing.
 */
export default function TerminalPanel({ open, onClose, project, session, isMobile = false }: TerminalPanelProps) {
  const { t } = useTranslation();

  if (!open) {
    return null;
  }

  return (
    <section
      aria-label={t('terminalPanel.title')}
      className={
        isMobile
          ? 'absolute inset-0 z-20 flex flex-col overflow-hidden bg-background'
          : 'flex h-full min-w-0 flex-1 flex-col overflow-hidden border-l border-border/60'
      }
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <span className="text-xs font-medium text-muted-foreground">{t('terminalPanel.title')}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('terminalPanel.close')}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <StandaloneShell
          project={project}
          session={session}
          showHeader={false}
          isActive
          isVisible
          role="panel"
        />
      </div>
    </section>
  );
}
