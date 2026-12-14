import { useCallback, useState } from 'react';

import type { Project, ProjectSession, ShellInputBridge } from '@/shared/types';
import { Shell } from '@/modules/shell';
import StandaloneShellEmptyState from '@/modules/standalone-shell/StandaloneShellEmptyState';
import StandaloneShellHeader from '@/modules/standalone-shell/StandaloneShellHeader';

type StandaloneShellProps = {
  project?: Project | null;
  session?: ProjectSession | null;
  command?: string | null;
  isPlainShell?: boolean | null;
  isActive?: boolean;
  /** False while the parent hides the terminal (split view); it stays mounted and connected. */
  isVisible?: boolean;
  autoConnect?: boolean;
  onComplete?: ((exitCode: number) => void) | null;
  onClose?: (() => void) | null;
  title?: string | null;
  className?: string;
  showHeader?: boolean;
  compact?: boolean;
  minimal?: boolean;
  /** Passed to the shell so the chat composer can write to this terminal in split view. */
  inputBridge?: ShellInputBridge | null;
  /** Passed to the shell: 'bridge' for the hidden terminal behind the chat, 'panel' (default) for one the person looks at. */
  role?: 'bridge' | 'panel';
};

/** This module's only public export: used by the project-workspace module for its shell tab and by provider-auth to run an interactive login command. */
export default function StandaloneShell({
  project = null,
  session = null,
  command = null,
  isPlainShell = null,
  isActive = true,
  isVisible = true,
  autoConnect = true,
  onComplete = null,
  onClose = null,
  title = null,
  className = '',
  showHeader = true,
  compact = false,
  minimal = false,
  inputBridge = null,
  role = 'panel',
}: StandaloneShellProps) {
  const [isCompleted, setIsCompleted] = useState(false);

  // Keep `compact` in the public API for compatibility with existing callers.
  void compact;

  const shouldUsePlainShell = isPlainShell !== null ? isPlainShell : command !== null;

  const handleProcessComplete = useCallback(
    (exitCode: number) => {
      setIsCompleted(true);
      onComplete?.(exitCode);
    },
    [onComplete],
  );

  if (!project) {
    return <StandaloneShellEmptyState className={className} />;
  }

  return (
    <div className={`flex h-full w-full flex-col ${className}`}>
      {!minimal && showHeader && title && (
        <StandaloneShellHeader title={title} isCompleted={isCompleted} onClose={onClose} />
      )}

      <div className="min-h-0 w-full flex-1">
        <Shell
          selectedProject={project}
          selectedSession={session}
          initialCommand={command}
          isPlainShell={shouldUsePlainShell}
          isActive={isActive}
          isVisible={isVisible}
          onProcessComplete={handleProcessComplete}
          minimal={minimal}
          autoConnect={minimal ? true : autoConnect}
          inputBridge={inputBridge}
          role={role}
        />
      </div>
    </div>
  );
}
