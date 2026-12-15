import { useEffect, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { cn } from '@/shared/utils';
import { useMarkdownWorkspaceProjectId } from '@/modules/chat/context/MarkdownWorkspaceContext';

const FAILURE_MS = 4000;

/** Whether this browser is on the computer the server runs on, where a folder window can be seen. */
const isThisComputer = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

/** Set by the desktop app (electron/preload.cjs); absent in a browser. */
type DesktopFolders = { reveal?: (path: string) => Promise<void> };
const getDesktopReveal = () => (window as Window & { codecliDesktopFolders?: DesktopFolders }).codecliDesktopFolders?.reveal;

type FilePathCodeProps = { path: string; className: string; children?: ReactNode };

/**
 * A path in a message: a click shows it in the file manager. From another
 * device it stays plain code. Rendered by Markdown for inline code.
 */
export default function FilePathCode({ path, className, children }: FilePathCodeProps) {
  const { t } = useTranslation('chat');
  const projectId = useMarkdownWorkspaceProjectId();
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!hasFailed) return undefined;
    const timer = setTimeout(() => setHasFailed(false), FAILURE_MS);
    return () => clearTimeout(timer);
  }, [hasFailed]);

  if (!isThisComputer()) return <code className={className}>{children}</code>;

  const reveal = async (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault();
    // Dragging over the path to copy it ends in a click too.
    if (event.type === 'click' && window.getSelection()?.isCollapsed === false) return;
    setHasFailed(false);
    try {
      const revealInDesktop = getDesktopReveal();
      const response = await api.system.revealPath(path, projectId, Boolean(revealInDesktop));
      if (response.ok && revealInDesktop) {
        const body = await response.json() as { data: { path: string } };
        await revealInDesktop(body.data.path);
      }
      setHasFailed(!response.ok);
    } catch {
      setHasFailed(true);
    }
  };

  return (
    <>
      {/* Not a <button>, which would not wrap a long path with the text around it. */}
      <code
        role="button"
        tabIndex={0}
        title={t('filePath.show')}
        className={cn(className, '[cursor:pointer] text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-blue-400')}
        onClick={(event) => void reveal(event)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') void reveal(event);
        }}
      >
        {children}
      </code>
      {hasFailed && <span role="status" className="ml-1 text-xs text-destructive">{t('filePath.notFound')}</span>}
    </>
  );
}
