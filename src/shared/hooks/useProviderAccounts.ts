import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import { PROVIDER_ACCOUNTS_CHANGED_EVENT } from '@/shared/constants';
import type { AccountProvider, ProviderAccountList } from '@/shared/types';

const NO_ACCOUNTS: ProviderAccountList = { supported: false, accounts: [] };

/** Used by the settings' account list and the sidebar's account menu: one agent's saved logins, and what can be done with them. A change made in one of them reaches the other. */
export function useProviderAccounts(provider: AccountProvider) {
  // What the server last answered; nothing is offered until it has.
  const [list, setList] = useState<ProviderAccountList>(NO_ACCOUNTS);
  // The server's reason for refusing the last change, shown beside the list.
  const [error, setError] = useState<string | null>(null);
  // Holds the buttons while a change is on its way, so it is not sent twice.
  const [isBusy, setIsBusy] = useState(false);
  // Only the newest answer counts: an older one may describe the previous account.
  const newestRequest = useRef(0);

  const load = useCallback(async () => {
    newestRequest.current += 1;
    const request = newestRequest.current;
    try {
      const { data } = await readApiJson<{ data: ProviderAccountList }>(await api.providers.accounts(provider));
      if (request === newestRequest.current) setList(data);
    } catch {
      // The list stays as it was; the next change or opening asks again.
    }
  }, [provider]);

  useEffect(() => {
    void load();
    const reload = () => { void load(); };
    window.addEventListener(PROVIDER_ACCOUNTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(PROVIDER_ACCOUNTS_CHANGED_EVENT, reload);
  }, [load]);

  /** True when the server did it; otherwise `error` says why not. */
  const change = useCallback(async (request: () => Promise<Response>): Promise<boolean> => {
    setIsBusy(true);
    setError(null);
    try {
      const { data } = await readApiJson<{ data: ProviderAccountList }>(await request());
      newestRequest.current += 1;
      setList(data);
      window.dispatchEvent(new Event(PROVIDER_ACCOUNTS_CHANGED_EVENT));
      return true;
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : String(caughtError));
      return false;
    } finally {
      setIsBusy(false);
    }
  }, []);

  return {
    ...list,
    error,
    isBusy,
    refresh: load,
    switchTo: useCallback((id: string) => change(() => api.providers.switchAccount(provider, id)), [change, provider]),
    remove: useCallback((id: string) => change(() => api.providers.removeAccount(provider, id)), [change, provider]),
    prepareLogin: useCallback(() => change(() => api.providers.prepareLogin(provider)), [change, provider]),
    finishLogin: useCallback(() => change(() => api.providers.finishLogin(provider)), [change, provider]),
  };
}
