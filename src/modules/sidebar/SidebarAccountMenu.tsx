import { Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';

import { useProviderAccounts } from '@/shared/hooks/useProviderAccounts';
import { ActionMenu, LLMProviderLogo } from '@/shared/ui';
import type { AccountProvider } from '@/shared/types';

const AGENTS: Record<AccountProvider, { name: string; Logo: (props: { className?: string }) => ReactNode }> = {
  claude: { name: 'Claude', Logo: (props) => <LLMProviderLogo provider="claude" {...props} /> },
  codex: { name: 'Codex', Logo: (props) => <LLMProviderLogo provider="codex" {...props} /> },
};

type SidebarAccountMenuProps = {
  provider: AccountProvider;
  onShowSettings: () => void;
  t: TFunction;
};

/** Rendered by SidebarFooter for Claude and for Codex: a button on the updates row that tells the account in use and opens the others. Nothing before the first sign-in. */
export default function SidebarAccountMenu({ provider, onShowSettings, t }: SidebarAccountMenuProps) {
  const { accounts, error, isBusy, refresh, switchTo } = useProviderAccounts(provider);
  if (accounts.length === 0) return null;

  const { name, Logo } = AGENTS[provider];
  const active = accounts.find((account) => account.isActive);
  const label = active?.email ?? t('accounts.none', { agent: name });

  return (
    <>
      <span title={t('accounts.menu', { agent: name, email: label })} className="flex flex-shrink-0">
        <ActionMenu
          label={label}
          ariaLabel={t('accounts.menu', { agent: name, email: label })}
          icon={Logo}
          iconOnly
          header={<p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">{name}</p>}
          portal
          variant="ghost"
          size="sm"
          disabled={isBusy}
          triggerClassName="h-8 w-8 p-0 max-md:h-11 max-md:w-11"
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
      </span>
      {error && <p role="alert" className="order-last w-full break-words px-2.5 pb-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </>
  );
}
