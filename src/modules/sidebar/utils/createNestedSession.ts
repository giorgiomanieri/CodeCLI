import type { TFunction } from 'i18next';

import { api } from '@/shared/api';

/** Creates a session nested under `sessionId`, from the session menus. Its row arrives over the websocket, under that one; a double click renames it. */
export async function createNestedSession(sessionId: string, t: TFunction): Promise<void> {
  const response = await api.createNestedSession(sessionId, t('sessions.nestedSessionName')).catch(() => null);
  if (!response?.ok) alert(t('messages.nestedSessionError'));
}
