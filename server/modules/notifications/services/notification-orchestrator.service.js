import webPush from 'web-push';

import { notificationPreferencesDb, pushSubscriptionsDb, sessionsDb, userPreferencesDb } from '@/modules/database/index.js';
import { sendDesktopNotification as sendDesktopNotificationToClients } from '@/modules/notifications/services/desktop-notification-clients.service.js';
import { sendPhoneNotification } from '@/modules/notifications/services/phone-notifications.service.js';
import { webhookNotificationsService } from '@/modules/notifications/services/webhook-notifications.service.js';

const KIND_TO_PREF_KEY = {
  action_required: 'actionRequired',
  stop: 'stop',
  error: 'error'
};

const PROVIDER_LABELS = {
  claude: 'Claude',
  cursor: 'Cursor',
  codex: 'Codex'
};

// Notifications reach a phone or the desktop without the interface, so their
// texts are translated here, in the languages the interface is complete in.
const NOTIFICATION_TEXTS = {
  en: {
    toolApproval: 'Action Required: Tool "{{tool}}" needs approval',
    anyApproval: 'Action Required: A tool needs your approval',
    question: 'Waiting for your answer',
    stopped: 'Run Stopped: The run has stopped',
    background: 'Background work finished',
    failed: 'Run Failed: {{error}}',
    failedUnknown: 'Run Failed: The run encountered an error',
    generic: 'You have a new notification',
    pushEnabled: 'Push notifications are now enabled!',
    system: 'System',
  },
  fr: {
    toolApproval: 'Action requise : l\'outil "{{tool}}" attend votre accord',
    anyApproval: 'Action requise : un outil attend votre accord',
    question: 'attend votre réponse',
    completed: 'terminé',
    aborted: 'interrompu',
    stopped: 'Exécution arrêtée',
    background: 'Travail en arrière-plan terminé',
    failed: 'Échec de l\'exécution : {{error}}',
    failedUnknown: 'Échec de l\'exécution : une erreur est survenue',
    generic: 'Vous avez une nouvelle notification',
    pushEnabled: 'Les notifications push sont activées !',
    system: 'Système',
  },
  es: {
    toolApproval: 'Acción necesaria: la herramienta "{{tool}}" espera tu aprobación',
    anyApproval: 'Acción necesaria: una herramienta espera tu aprobación',
    question: 'espera tu respuesta',
    completed: 'terminado',
    aborted: 'interrumpido',
    stopped: 'La ejecución se ha detenido',
    background: 'Trabajo en segundo plano terminado',
    failed: 'La ejecución ha fallado: {{error}}',
    failedUnknown: 'La ejecución ha fallado por un error',
    generic: 'Tienes una notificación nueva',
    pushEnabled: '¡Las notificaciones push están activadas!',
    system: 'Sistema',
  },
  de: {
    toolApproval: 'Aktion erforderlich: Das Tool "{{tool}}" wartet auf deine Freigabe',
    anyApproval: 'Aktion erforderlich: Ein Tool wartet auf deine Freigabe',
    question: 'wartet auf deine Antwort',
    completed: 'fertig',
    aborted: 'abgebrochen',
    stopped: 'Durchlauf beendet',
    background: 'Hintergrundarbeit abgeschlossen',
    failed: 'Durchlauf fehlgeschlagen: {{error}}',
    failedUnknown: 'Durchlauf wegen eines Fehlers fehlgeschlagen',
    generic: 'Du hast eine neue Benachrichtigung',
    pushEnabled: 'Push-Benachrichtigungen sind jetzt aktiviert!',
    system: 'System',
  },
  it: {
    toolApproval: 'Serve una conferma: lo strumento "{{tool}}" attende la tua approvazione',
    anyApproval: 'Serve una conferma: uno strumento attende la tua approvazione',
    question: 'attende una tua risposta',
    completed: 'completato',
    aborted: 'interrotto',
    stopped: 'L\'esecuzione si è fermata',
    background: 'Lavoro in background completato',
    failed: 'Esecuzione non riuscita: {{error}}',
    failedUnknown: 'Esecuzione non riuscita per un errore',
    generic: 'Hai una nuova notifica',
    pushEnabled: 'Le notifiche push sono attive!',
    system: 'Sistema',
  }
};

const recentEventKeys = new Map();
const DEDUPE_WINDOW_MS = 20000;

const cleanupOldEventKeys = () => {
  const now = Date.now();
  for (const [key, timestamp] of recentEventKeys.entries()) {
    if (now - timestamp > DEDUPE_WINDOW_MS) {
      recentEventKeys.delete(key);
    }
  }
};

function isNotificationEventEnabled(preferences, event) {
  const prefEventKey = KIND_TO_PREF_KEY[event.kind];
  const eventEnabled = prefEventKey ? Boolean(preferences?.events?.[prefEventKey]) : true;

  return eventEnabled;
}

// Each channel on its own: what reached the phone has not reached the desktop.
function isDuplicate(event, channelId) {
  cleanupOldEventKeys();
  const eventKey = event.dedupeKey || `${event.provider}:${event.kind || 'info'}:${event.code || 'generic'}:${event.sessionId || 'none'}`;
  const key = `${channelId}|${eventKey}`;
  if (recentEventKeys.has(key)) {
    return true;
  }
  recentEventKeys.set(key, Date.now());
  return false;
}

function createNotificationEvent({
  provider,
  sessionId = null,
  kind = 'info',
  code = 'generic.info',
  meta = {},
  severity = 'info',
  dedupeKey = null,
  requiresUserAction = false
}) {
  return {
    provider,
    sessionId,
    kind,
    code,
    meta,
    severity,
    requiresUserAction,
    dedupeKey,
    createdAt: new Date().toISOString()
  };
}

function normalizeErrorMessage(error) {
  if (typeof error === 'string') {
    return error;
  }

  if (error && typeof error.message === 'string') {
    return error.message;
  }

  if (error == null) {
    return 'Unknown error';
  }

  return String(error);
}

function normalizeSessionName(sessionName) {
  if (typeof sessionName !== 'string') {
    return null;
  }

  const normalized = sessionName.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return null;
  }

  return normalized.length > 80 ? `${normalized.slice(0, 77)}...` : normalized;
}

function rowMatchesProvider(row, provider) {
  return row && (!provider || row.provider === provider);
}

function resolveSessionRow(sessionId, provider) {
  if (!sessionId) {
    return null;
  }

  const appSessionRow = sessionsDb.getSessionById(sessionId);
  if (rowMatchesProvider(appSessionRow, provider)) {
    return appSessionRow;
  }

  const providerSessionRow = sessionsDb.getSessionByProviderSessionId(sessionId);
  if (rowMatchesProvider(providerSessionRow, provider)) {
    return providerSessionRow;
  }

  return null;
}

function normalizeNotificationSession(event) {
  if (!event?.sessionId || !event.provider || event.provider === 'system') {
    return event;
  }

  const row = resolveSessionRow(event.sessionId, event.provider);
  if (!row || row.session_id === event.sessionId) {
    return event;
  }

  return {
    ...event,
    sessionId: row.session_id
  };
}

function resolveSessionName(event) {
  const explicitSessionName = normalizeSessionName(event.meta?.sessionName);
  if (explicitSessionName) {
    return explicitSessionName;
  }

  if (!event.sessionId || !event.provider) {
    return null;
  }

  return normalizeSessionName(sessionsDb.getSessionName(event.sessionId, event.provider));
}

function buildNotificationPayload(event, language = 'en') {
  const normalizedEvent = normalizeNotificationSession(event);
  const meta = normalizedEvent.meta ?? {};
  const texts = NOTIFICATION_TEXTS[language] ?? NOTIFICATION_TEXTS.en;
  const CODE_MAP = {
    'permission.required': meta.toolName
      ? texts.toolApproval.replace('{{tool}}', () => meta.toolName)
      : texts.anyApproval,
    'question.asked': texts.question,
    'run.stopped': texts[meta.stopReason] || meta.stopReason || texts.stopped,
    'run.background_completed': texts.background,
    'run.failed': meta.error ? texts.failed.replace('{{error}}', () => meta.error) : texts.failedUnknown,
    'agent.notification': meta.message ? String(meta.message) : texts.generic,
    'push.enabled': texts.pushEnabled
  };
  const providerLabel = normalizedEvent.provider === 'system'
    ? texts.system
    : PROVIDER_LABELS[normalizedEvent.provider] || 'Assistant';
  const sessionName = resolveSessionName(normalizedEvent);
  const message = CODE_MAP[normalizedEvent.code] || texts.generic;

  return {
    title: sessionName || 'CodeCLI',
    body: `${providerLabel}: ${message}`,
    data: {
      sessionId: normalizedEvent.sessionId || null,
      code: normalizedEvent.code,
      provider: normalizedEvent.provider || null,
      sessionName,
      tag: `${normalizedEvent.provider || 'assistant'}:${normalizedEvent.sessionId || 'none'}:${normalizedEvent.code}`
    }
  };
}

function sendWebPushPayload(userId, payload) {
  const subscriptions = pushSubscriptionsDb.getSubscriptions(userId);
  if (!subscriptions.length) return Promise.resolve();

  const serializedPayload = JSON.stringify(payload);
  return Promise.allSettled(
    subscriptions.map((sub) =>
      webPush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.keys_p256dh,
            auth: sub.keys_auth
          }
        },
        serializedPayload
      )
    )
  ).then((results) => {
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        const statusCode = result.reason?.statusCode;
        if (statusCode === 410 || statusCode === 404) {
          pushSubscriptionsDb.removeSubscription(subscriptions[index].endpoint);
        }
      }
    });
  });
}

const notificationChannels = [
  {
    id: 'webPush',
    // TODO: Web push still uses push_subscriptions. Do not remove that table until
    // browser push subscriptions are migrated into notification_channel_endpoints.
    isEnabled: (preferences) => Boolean(preferences?.channels?.webPush),
    send: ({ userId, payload }) => sendWebPushPayload(userId, payload)
  },
  {
    id: 'desktop',
    isEnabled: (preferences) => Boolean(preferences?.channels?.desktop),
    send: ({ userId, payload }) => sendDesktopNotificationToClients(userId, payload)
  },
  {
    id: 'phone',
    // The paired phones of the Android app: on until the person turns it off. They ring only when
    // Claude needs an answer; a finished or failed run can wait.
    isEnabled: (preferences, event) => preferences?.channels?.phone !== false && event.kind === 'action_required',
    send: ({ userId, payload }) => sendPhoneNotification({ userId, payload })
  },
  {
    id: 'webhook',
    // Gated by the webhook endpoint row's own `enabled` flag instead of
    // preferences.channels, which the Settings client rewrites with only its
    // known keys. The channel sends run lifecycle events only.
    isEnabled: () => true,
    // The dedupe window keeps a person from being pinged twice, but it also
    // swallows a second run of the same session that ends the same way within
    // 20 s. Each run reports its end once at the source, and receivers dedupe
    // on the event id, so every run is sent.
    bypassesDedupe: true,
    send: ({ userId, event }) => webhookNotificationsService.sendForEvent({ userId, event })
  }
];

/**
 * `only` and `except` name one channel, for what concerns just it or all the others.
 * @param {{ userId: any, event: any, only?: string | null, except?: string | null }} input
 */
function notifyUserIfEnabled({ userId, event, only = null, except = null }) {
  if (!userId || !event) {
    return;
  }

  const normalizedEvent = normalizeNotificationSession(event);
  const preferences = notificationPreferencesDb.getPreferences(userId);
  if (!isNotificationEventEnabled(preferences, normalizedEvent)) {
    return;
  }

  const payload = buildNotificationPayload(normalizedEvent, userPreferencesDb.getPreferences(userId).userLanguage);
  for (const channel of notificationChannels) {
    if ((only && channel.id !== only) || channel.id === except || !channel.isEnabled(preferences, normalizedEvent)) {
      continue;
    }
    if (!channel.bypassesDedupe && isDuplicate(normalizedEvent, channel.id)) {
      continue;
    }
    Promise.resolve(channel.send({ userId, event: normalizedEvent, payload })).catch((err) => {
      console.error(`Notification channel "${channel.id}" send error:`, err);
    });
  }
}

function notifyRunStopped({ userId, provider, sessionId = null, stopReason = 'completed', sessionName = null }) {
  notifyUserIfEnabled({
    userId,
    event: createNotificationEvent({
      provider,
      sessionId,
      kind: 'stop',
      code: 'run.stopped',
      meta: { stopReason, sessionName },
      severity: 'info',
      dedupeKey: `${provider}:run:stop:${sessionId || 'none'}:${stopReason}`
    })
  });
}

/**
 * Reports background work that finished after its turn had already completed.
 *
 * Uses the `stop` kind so it rides the existing "run stopped" preference rather
 * than needing a new opt-in that would default to off. No explicit dedupeKey, so
 * the default composite key collapses repeats inside the dedupe window (on the
 * channels that dedupe; the webhook sends each).
 */
function notifyBackgroundWorkCompleted({ userId, provider, sessionId = null, sessionName = null }) {
  notifyUserIfEnabled({
    userId,
    event: createNotificationEvent({
      provider,
      sessionId,
      kind: 'stop',
      code: 'run.background_completed',
      meta: { sessionName },
      severity: 'info'
    })
  });
}

function notifyRunFailed({ userId, provider, sessionId = null, error, sessionName = null }) {
  const errorMessage = normalizeErrorMessage(error);

  notifyUserIfEnabled({
    userId,
    event: createNotificationEvent({
      provider,
      sessionId,
      kind: 'error',
      code: 'run.failed',
      meta: { error: errorMessage, sessionName },
      severity: 'error',
      dedupeKey: `${provider}:run:error:${sessionId || 'none'}:${errorMessage}`
    })
  });
}

export {
  buildNotificationPayload,
  createNotificationEvent,
  notifyUserIfEnabled,
  notifyRunStopped,
  notifyRunFailed,
  notifyBackgroundWorkCompleted
};
