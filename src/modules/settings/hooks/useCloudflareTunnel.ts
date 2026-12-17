import { useFollowedStatus } from '@/modules/settings/hooks/useFollowedStatus';
import { api } from '@/shared/api';
import type { CloudflareTunnelStatus } from '@/shared/types';

type CloudflareTunnelAction = 'install' | 'signIn' | 'createAddress' | 'enable' | 'disable' | 'remove';

const readStatus = () => api.cloudflareTunnel.status();

/** Used by CloudflarePanel: how far this computer's own address is, and the calls that take it on. */
export function useCloudflareTunnel() {
  const { act, ...followed } = useFollowedStatus<CloudflareTunnelStatus, CloudflareTunnelAction>(readStatus);
  return {
    ...followed,
    act: (action: 'install' | 'enable' | 'disable' | 'remove') => act(action, () => api.cloudflareTunnel[action]()),
    signIn: (useOtherDomain: boolean) => act('signIn', () => api.cloudflareTunnel.signIn(useOtherDomain)),
    createAddress: (hostname: string) => act('createAddress', () => api.cloudflareTunnel.createAddress(hostname)),
  };
}
