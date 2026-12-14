type AnyRecord = Record<string, any>;

export type ClaudeCacheTimer = { lastRequestAt: string; ttlMs: number };

const CACHE_TTL_5_MINUTES_MS = 300_000;
const CACHE_TTL_1_HOUR_MS = 3_600_000;

const asRecord = (value: unknown): AnyRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRecord) : undefined;

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * When the model last answered and how long the prompt cache it left behind
 * lasts: the newest assistant row with usage gives the time (a locally
 * fabricated `<synthetic>` row and a subagent's `isSidechain` row are not a
 * request of this session's cache), and the lifetime is 1 h when that response
 * wrote a 1 h cache entry, or only read the cache and the last entry written
 * before it was a 1 h one. Otherwise it is the default 5 minutes. Null for a
 * session with no such row.
 */
export const deriveCacheTimer = (rawMessages: AnyRecord[]): ClaudeCacheTimer | null => {
  let lastRequestAt: string | null = null;
  let lastWriteWasOneHour = false;
  let ttlMs = CACHE_TTL_5_MINUTES_MS;

  for (const raw of rawMessages) {
    if (raw?.isSidechain === true) {
      continue;
    }
    const message = asRecord(raw?.message);
    const model = typeof message?.model === 'string' ? message.model.trim() : '';
    if (message?.role !== 'assistant' || !model || model.startsWith('<')) {
      continue;
    }
    const usage = asRecord(message.usage);
    const timestamp = typeof raw?.timestamp === 'string' && raw.timestamp ? raw.timestamp : undefined;
    if (!usage || !timestamp || Number.isNaN(Date.parse(timestamp))) {
      continue;
    }

    const creation = asRecord(usage.cache_creation);
    const oneHourWritten = count(creation?.ephemeral_1h_input_tokens);
    const fiveMinutesWritten = count(creation?.ephemeral_5m_input_tokens);
    const written = count(usage.cache_creation_input_tokens);

    if (oneHourWritten > 0) {
      lastWriteWasOneHour = true;
    } else if (fiveMinutesWritten > 0 || written > 0) {
      lastWriteWasOneHour = false;
    }

    lastRequestAt = timestamp;
    ttlMs = oneHourWritten > 0 || (written === 0 && count(usage.cache_read_input_tokens) > 0 && lastWriteWasOneHour)
      ? CACHE_TTL_1_HOUR_MS
      : CACHE_TTL_5_MINUTES_MS;
  }

  return lastRequestAt ? { lastRequestAt, ttlMs } : null;
};
