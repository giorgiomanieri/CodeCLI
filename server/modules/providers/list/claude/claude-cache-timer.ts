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
 * request of this session's cache). The lifetime is the 1 h Claude Code uses,
 * except when that response wrote only a 5 minute cache entry, or only read the
 * cache and the last entry written before it was a 5 minute one. Null for a
 * session with no such row.
 */
export const deriveCacheTimer = (rawMessages: AnyRecord[]): ClaudeCacheTimer | null => {
  let lastRequestAt: string | null = null;
  let lastWriteWasFiveMinutes = false;
  let ttlMs = CACHE_TTL_1_HOUR_MS;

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

    // A write without the split by lifetime (an older Claude Code) says nothing about it.
    if (oneHourWritten > 0) {
      lastWriteWasFiveMinutes = false;
    } else if (fiveMinutesWritten > 0) {
      lastWriteWasFiveMinutes = true;
    }

    lastRequestAt = timestamp;
    const wroteOnlyFiveMinutes = fiveMinutesWritten > 0 && oneHourWritten === 0;
    const onlyReadFiveMinutes = written === 0 && lastWriteWasFiveMinutes;
    ttlMs = wroteOnlyFiveMinutes || onlyReadFiveMinutes ? CACHE_TTL_5_MINUTES_MS : CACHE_TTL_1_HOUR_MS;
  }

  return lastRequestAt ? { lastRequestAt, ttlMs } : null;
};
