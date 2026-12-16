import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import { cn } from '@/shared/utils';

type MobileSheetProps = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  /** Keeps the content mounted while closed, for controls that remember something. */
  keepMounted?: boolean;
  children: ReactNode;
};

/** Sheet from the bottom of a phone's screen, used by the composer's tools, the message actions and the export choices. */
export function MobileSheet({ isOpen, onClose, title, keepMounted = false, children }: MobileSheetProps) {
  const { t } = useTranslation('chat');
  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        forceMount={keepMounted}
        animationClassName="animate-bottom-sheet-content-show motion-reduce:animate-none"
        className="bottom-0 left-0 top-auto max-h-[85dvh] max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-b-none rounded-t-2xl border-x-0 border-b-0 px-2 pb-safe-area-inset-bottom"
      >
        <DialogTitle>{title}</DialogTitle>
        <div className="flex items-center justify-between pl-3 pt-1">
          <p className="min-w-0 truncate text-sm font-semibold text-foreground" aria-hidden>{title}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('misc.close')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-accent"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="pb-2">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

type MobileSheetActionProps = {
  icon: LucideIcon;
  label: string;
  description?: string;
  iconClassName?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>;

/** One full-width action of a MobileSheet, tall enough for a finger. */
export function MobileSheetAction({ icon: Icon, label, description, iconClassName, className, ...props }: MobileSheetActionProps) {
  return (
    <button
      type="button"
      className={cn('flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-foreground active:bg-accent disabled:opacity-40', className)}
      {...props}
    >
      <Icon className={cn('h-5 w-5 shrink-0 text-muted-foreground', iconClassName)} aria-hidden />
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {description && <span className="block text-xs text-muted-foreground">{description}</span>}
      </span>
    </button>
  );
}
