import { ArrowUpCircle, Loader2, RefreshCw } from 'lucide-react';
import type { TFunction } from 'i18next';

import { useDesktopUpdate } from '@/modules/sidebar/hooks/useDesktopUpdate';
import { cn } from '@/shared/utils';

type SidebarUpdateButtonProps = {
  /** Only the icon, for the collapsed sidebar. */
  isCompact?: boolean;
  t: TFunction;
};

/** Looks for a new CodeCLI, or installs the one found. The app itself asks before it downloads. */
export default function SidebarUpdateButton({ isCompact = false, t }: SidebarUpdateButtonProps) {
  const { state, check } = useDesktopUpdate();
  if (!state) return null;

  const { version, currentVersion, isBusy, progress } = state;
  const isDownloading = isBusy && progress !== null;
  const label = isDownloading
    ? t('version.downloading', { percent: Math.round(progress * 100) })
    : isBusy ? t('version.checking') : version ? t('version.updateTo', { version }) : t('version.check');
  const Icon = isBusy ? Loader2 : version ? ArrowUpCircle : RefreshCw;
  const isHighlighted = Boolean(version) || isDownloading;

  return (
    <button
      type="button"
      onClick={check}
      disabled={isBusy}
      aria-label={isCompact ? label : undefined}
      title={isCompact ? label : undefined}
      className={cn(
        'flex items-center rounded-lg text-xs transition-colors enabled:hover:bg-accent/80',
        isCompact ? 'h-8 w-8 justify-center' : 'min-w-0 flex-1 gap-2 px-2.5 py-2 text-left',
        isHighlighted ? 'font-medium text-primary' : 'text-muted-foreground enabled:hover:text-foreground',
      )}
    >
      <Icon className={cn('h-4 w-4 flex-shrink-0', isBusy && 'animate-spin')} />
      {!isCompact && (
        <>
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="flex-shrink-0 font-normal text-muted-foreground">{currentVersion}</span>
        </>
      )}
    </button>
  );
}
