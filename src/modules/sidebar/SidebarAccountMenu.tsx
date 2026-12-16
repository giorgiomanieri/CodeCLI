import { Settings, UserRound } from 'lucide-react';
import type { TFunction } from 'i18next';

import { useClaudeAccounts } from '@/shared/hooks/useClaudeAccounts';
import { ActionMenu } from '@/shared/ui';

type SidebarAccountMenuProps = {
  onShowSettings: () => void;
  t: TFunction;
};

/** Rendered by SidebarFooter: the Claude account in use, and the others one click away. Nothing with fewer than two to choose from. */
export default function SidebarAccountMenu({ onShowSettings, t }: SidebarAccountMenuProps) {
  const { accounts, error, isBusy, refresh, switchTo } = useClaudeAccounts();
  if (accounts.length < 2) return null;

  const active = accounts.find((account) => account.isActive);
  const label = active?.email ?? t('accounts.none');

  return (
    <div>
      <ActionMenu
        label={label}
        ariaLabel={t('accounts.menu', { email: label })}
        icon={UserRound}
        portal
        variant="ghost"
        size="sm"
        disabled={isBusy}
        className="w-full"
        triggerClassName="h-8 w-full justify-start gap-2 px-2.5 text-xs font-normal text-muted-foreground hover:text-foreground max-md:h-11 [&>span]:min-w-0 [&>span]:flex-1 [&>span]:truncate [&>span]:text-left"
        menuClassName="w-[260px] rounded-xl p-1.5 shadow-xl"
        itemClassName="[&_span]:break-words"
        onOpenChange={(open) => { if (open) void refresh(); }}
        items={[
          ...accounts.map((account) => ({
            key: account.id,
            label: account.email,
            description: account.isExpired
              ? t('accounts.expired')
              : [account.plan, account.organization].filter(Boolean).join(' · ') || undefined,
            isSelected: account.isActive,
            disabled: account.isExpired && !account.isActive,
            onSelect: () => { if (!account.isActive) void switchTo(account.id); },
          })),
          { key: 'manage', label: t('accounts.manage'), icon: Settings, showDividerBefore: true, onSelect: onShowSettings },
        ]}
      />
      {error && <p role="alert" className="break-words px-2.5 pb-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
