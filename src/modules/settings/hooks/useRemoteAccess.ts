import { useFollowedStatus } from '@/modules/settings/hooks/useFollowedStatus';
import { api } from '@/shared/api';
import type { RemoteAccessStatus } from '@/shared/types';

type RemoteAccessAction = 'install' | 'connect' | 'enable' | 'disable';

const readStatus = () => api.remoteAccess.status();

/** Used by TailscalePanel: how far the access from outside is, and the calls that take it on. */
export function useRemoteAccess() {
  const { act, ...followed } = useFollowedStatus<RemoteAccessStatus, RemoteAccessAction>(readStatus);
  return { ...followed, act: (action: RemoteAccessAction) => act(action, () => api.remoteAccess[action]()) };
}
