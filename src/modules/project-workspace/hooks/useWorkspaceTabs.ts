import { Blocks, MessageSquare, MonitorPlay } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePlugins } from '@/modules/plugins';
import type { AppTab } from '@/shared/types';
import { getLocalizedPluginText } from '@/shared/utils';

/** The views the workspace can show, named in the user's language. Used by WorkspaceTabs on a desktop and by MobileWorkspaceHeader's menu on a phone. */
export function useWorkspaceTabs(shouldShowBrowserTab: boolean) {
  const { t, i18n } = useTranslation(['common', 'settings']);
  const { plugins } = usePlugins();

  return {
    builtInTabs: [
      { id: 'chat' as AppTab, label: t('tabs.chat'), icon: MessageSquare },
      ...(shouldShowBrowserTab ? [{ id: 'browser' as AppTab, label: t('tabs.browser'), icon: MonitorPlay }] : []),
      { id: 'mods' as AppTab, label: t('tabs.mods'), icon: Blocks },
    ],
    pluginTabs: plugins
      .filter((plugin) => plugin.enabled)
      .map((plugin) => ({
        id: `plugin:${plugin.name}` as AppTab,
        label: getLocalizedPluginText(plugin, i18n).name,
        pluginName: plugin.name,
        iconFile: plugin.icon,
      })),
  };
}
