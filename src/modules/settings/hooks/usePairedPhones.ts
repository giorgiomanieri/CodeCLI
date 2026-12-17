import { useCallback, useEffect, useState } from 'react';

import { useFollowedStatus } from '@/modules/settings/hooks/useFollowedStatus';
import { api, readApiJson } from '@/shared/api';
import type { PairedPhone } from '@/shared/types';

type Pairing = { uri: string; expiresAt: number };

const readPhones = () => api.phones.list();

/** Used by PairedPhones: the phones that may connect, and the code that adds one. */
export function usePairedPhones() {
  const { status: phones, pending, error, act } = useFollowedStatus<PairedPhone[], 'disconnect'>(readPhones);
  // The code on the screen, with the phones there were before it.
  const [pairing, setPairing] = useState<(Pairing & { knownIds: string[] }) | null>(null);
  // Why no code could be made.
  const [pairingError, setPairingError] = useState<string | null>(null);
  // The clock of the code's remaining time; it runs only while there is one.
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!pairing) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  const pair = useCallback(async () => {
    setPairingError(null);
    try {
      const { data } = await readApiJson<{ data: Pairing }>(await api.phones.createPairing());
      setNow(Date.now());
      setPairing({ ...data, knownIds: (phones ?? []).map(({ id }) => id) });
    } catch (caught) {
      setPairing(null);
      setPairingError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [phones]);

  const isUsed = pairing !== null && (phones ?? []).some(({ id }) => !pairing.knownIds.includes(id));
  const secondsLeft = pairing && !isUsed ? Math.ceil((pairing.expiresAt - now) / 1000) : 0;

  return {
    phones,
    isBusy: pending !== null,
    error: pairingError ?? error,
    pairing: pairing && secondsLeft > 0 ? { uri: pairing.uri, secondsLeft } : null,
    pair,
    disconnect: (id: string) => act('disconnect', () => api.phones.disconnect(id)),
  };
}
