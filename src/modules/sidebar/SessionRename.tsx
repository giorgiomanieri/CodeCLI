import { useEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';
import type { TFunction } from 'i18next';

type SessionRenameProps = {
  renameDraft: string;
  onRenameDraftChange: (draft: string) => void;
  onCancel: () => void;
  onSave: () => void;
  t: TFunction;
};

/** The inline rename of a desktop session row; SidebarSessionItem shows it over the row while a rename is open. */
export default function SessionRename({ renameDraft, onRenameDraftChange, onCancel, onSave, t }: SessionRenameProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Dismissed only by a click outside the panel, matching Escape and the cancel button.
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const container = containerRef.current;
      if (container && !container.contains(event.target as Node)) {
        onCancel();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [onCancel]);

  return (
    <div ref={containerRef} className="absolute right-1 top-0.5 flex items-center gap-1">
      <input
        type="text"
        value={renameDraft}
        onChange={(event) => onRenameDraftChange(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            onSave();
          } else if (event.key === 'Escape') {
            onCancel();
          }
        }}
        onClick={(event) => event.stopPropagation()}
        className="w-32 rounded border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
        autoFocus
      />
      <button
        className="flex h-6 w-6 items-center justify-center rounded bg-green-50 hover:bg-green-100 dark:bg-green-900/20 dark:hover:bg-green-900/40"
        onClick={(event) => {
          event.stopPropagation();
          onSave();
        }}
        title={t('tooltips.save')}
      >
        <Check className="h-3 w-3 text-green-600 dark:text-green-400" />
      </button>
      <button
        className="flex h-6 w-6 items-center justify-center rounded bg-gray-50 hover:bg-gray-100 dark:bg-gray-900/20 dark:hover:bg-gray-900/40"
        onClick={(event) => {
          event.stopPropagation();
          onCancel();
        }}
        title={t('tooltips.cancel')}
      >
        <X className="h-3 w-3 text-gray-600 dark:text-gray-400" />
      </button>
    </div>
  );
}
