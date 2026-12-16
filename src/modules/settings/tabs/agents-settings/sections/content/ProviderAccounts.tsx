import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ProviderLoginModal } from '@/modules/provider-auth';
import { useProviderAccounts } from '@/shared/hooks/useProviderAccounts';
import { Badge, Button } from '@/shared/ui';
import type { AccountProvider, ProviderAccount } from '@/shared/types';

/** They end by themselves once signed in, unlike `claude /login`, which opens a session. The server finds the `codex` to run. */
const LOGIN_COMMANDS: Record<AccountProvider, string> = {
  claude: 'claude auth login',
  codex: 'codex login',
};

type ProviderAccountsProps = {
  provider: AccountProvider;
  /** The agent's name. */
  name: string;
  textClass: string;
  subtextClass: string;
  buttonClass: string;
  /** What to show where the server cannot switch accounts. */
  fallback: ReactNode;
};

/** Rendered by AccountContent for Claude and Codex, keyed by agent: the saved logins, the one in use, and how to switch, add and remove them. */
export default function ProviderAccounts({ provider, name, textClass, subtextClass, buttonClass, fallback }: ProviderAccountsProps) {
  const { t } = useTranslation('settings');
  const { supported, accounts, error, isBusy, switchTo, remove, prepareLogin, finishLogin } = useProviderAccounts(provider);
  // Whether the sign-in terminal is open over the settings.
  const [isSigningIn, setIsSigningIn] = useState(false);

  if (!supported) {
    return fallback;
  }

  const signIn = async () => {
    if (await prepareLogin()) setIsSigningIn(true);
  };

  const confirmRemove = (account: ProviderAccount) => {
    if (window.confirm(t('agents.accounts.confirmRemove', { email: account.email }))) void remove(account.id);
  };

  return (
    <div className="border-t border-border/50 pt-4" data-testid="provider-accounts">
      <div className={`font-medium ${textClass}`}>{t('agents.accounts.title', { agent: name })}</div>
      <p className={`text-sm ${subtextClass}`}>{t(`agents.accounts.description.${provider}`)}</p>

      {accounts.length > 0 && (
        <ul className="mt-3 divide-y divide-border/60 rounded-lg border border-border/60 bg-background/60">
          {accounts.map((account) => {
            const details = [account.plan, account.organization].filter(Boolean).join(' · ');
            return (
              <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                <div className="min-w-40 flex-1">
                  <div className="break-all text-sm font-medium text-foreground">{account.email}</div>
                  {details && <div className="break-words text-xs text-muted-foreground">{details}</div>}
                  {account.isExpired && (
                    <div className="text-xs text-amber-700 dark:text-amber-300">{t('agents.accounts.expired')}</div>
                  )}
                </div>
                {account.isActive ? (
                  <Badge variant="secondary" className="bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300">
                    {t('agents.accounts.active')}
                  </Badge>
                ) : (
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="max-md:h-11"
                      disabled={isBusy}
                      onClick={() => void (account.isExpired ? signIn() : switchTo(account.id))}
                      aria-label={t(account.isExpired ? 'agents.accounts.signInTo' : 'agents.accounts.switchTo', { email: account.email })}
                    >
                      {t(account.isExpired ? 'agents.login.button' : 'agents.accounts.use')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-md:h-11 max-md:w-11 px-2 text-muted-foreground"
                      disabled={isBusy}
                      onClick={() => confirmRemove(account)}
                      title={t('agents.accounts.remove')}
                      aria-label={t('agents.accounts.removeNamed', { email: account.email })}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && <p role="alert" className="mt-3 break-words text-sm text-red-600 dark:text-red-400">{error}</p>}

      <Button size="sm" className={`max-md:h-11 mt-3 text-white ${buttonClass}`} disabled={isBusy} onClick={() => void signIn()}>
        {isBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
        {t(accounts.length > 0 ? 'agents.accounts.add' : 'agents.login.button')}
      </Button>

      {/* On the page itself: the settings panel it belongs to scrolls and clips. */}
      {isSigningIn && createPortal(
        <ProviderLoginModal
          isOpen
          provider={provider}
          customCommand={LOGIN_COMMANDS[provider]}
          onComplete={(exitCode) => {
            // Signed in: nothing more to read there. After a failure the terminal stays, to say why.
            if (exitCode === 0) setIsSigningIn(false);
            void finishLogin();
          }}
          onClose={() => {
            setIsSigningIn(false);
            // Also here: it may have been given up, or have ended without its exit code arriving.
            void finishLogin();
          }}
        />,
        document.body,
      )}
    </div>
  );
}
