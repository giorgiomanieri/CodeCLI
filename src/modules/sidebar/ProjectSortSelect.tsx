import { ArrowDownUp } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';

import type { ProjectSortOrder } from '@/shared/types';
import { subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { readProjectSortOrder } from '@/modules/sidebar/utils/sidebarStoredPreferences';

/** Rendered by SidebarHeader above the projects: the order they are listed in, the same choice as in the settings. */
export default function ProjectSortSelect({ t }: { t: TFunction }) {
  const order = useSyncExternalStore(subscribeToUserPreferences, readProjectSortOrder);
  return (
    <label className="flex items-center justify-end gap-1.5 px-1 text-xs text-muted-foreground">
      <ArrowDownUp className="h-3.5 w-3.5" aria-hidden />
      <span>{t('projects.sort.label')}</span>
      <select
        value={order}
        onChange={(event) => writeUserPreference('projectSortOrder', event.target.value as ProjectSortOrder)}
        className="h-7 cursor-pointer rounded-md border border-border/60 bg-background px-1.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring touch:h-9"
      >
        <option value="date">{t('projects.sort.date')}</option>
        <option value="name">{t('projects.sort.name')}</option>
      </select>
    </label>
  );
}
