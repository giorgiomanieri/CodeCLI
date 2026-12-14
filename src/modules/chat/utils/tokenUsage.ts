import { useSyncExternalStore } from 'react';

/** The four counters the API reports for a response, in the spelling the UI uses. */
export type TokenCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

/** What a message carries of the API's `usage`, as `responseUsage`: the counters and the id of the response they belong to. */
type TokenUsageCarrier = {
  responseUsage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  responseUsageId?: string;
};

const ZERO_COUNTS: TokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** The tokens a message reports, or null when it carries no usage (a user turn, a provider that reports none). */
export function messageTokenCounts(message: TokenUsageCarrier | null | undefined): TokenCounts | null {
  const usage = message?.responseUsage;
  if (!usage) {
    return null;
  }

  return {
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: count(usage.cache_creation_input_tokens),
  };
}

/**
 * The tokens a whole session has used. A response the JSONL splits over several
 * rows repeats its `message.id`, and the last of those rows holds the final
 * counters, so each id counts once, with that row. A message that names no id
 * is a response of its own.
 */
export function sumSessionTokens(messages: readonly TokenUsageCarrier[]): TokenCounts {
  const responses: TokenCounts[] = [];
  const indexById = new Map<string, number>();

  for (const message of messages) {
    const counts = messageTokenCounts(message);
    if (!counts) {
      continue;
    }

    const id = message.responseUsageId;
    const known = id === undefined ? undefined : indexById.get(id);
    if (known !== undefined) {
      responses[known] = counts;
    } else {
      if (id !== undefined) {
        indexById.set(id, responses.length);
      }
      responses.push(counts);
    }
  }

  return responses.reduce<TokenCounts>(
    (total, counts) => ({
      input: total.input + counts.input,
      output: total.output + counts.output,
      cacheRead: total.cacheRead + counts.cacheRead,
      cacheWrite: total.cacheWrite + counts.cacheWrite,
    }),
    ZERO_COUNTS,
  );
}

/** One decimal below 10 ("1,2"), none above ("18"); a trailing ",0" is dropped. */
const compact = (value: number): string =>
  value < 10 ? String(Math.round(value * 10) / 10).replace('.', ',') : String(Math.round(value));

/** A token count in the short Italian spelling: "340", "1,2k", "18k", "1,1M". */
export function formatTokenCount(n: number): string {
  const value = Math.max(0, Math.round(n));
  if (value < 1000) {
    return String(value);
  }

  const thousands = Math.round(value / 100) / 10;
  if (thousands < 1000) {
    return `${compact(value / 1000)}k`;
  }

  return `${compact(value / 1_000_000)}M`;
}

// ---------------------------------------------------------------------------
// The open session's total, shared with the workspace header. The chat owns the
// transcript and the header sits outside it, so the chat publishes the total
// here and the header reads it.
// ---------------------------------------------------------------------------

const totals = new Map<string, TokenCounts>();
const listeners = new Set<() => void>();

const sameCounts = (a: TokenCounts, b: TokenCounts): boolean =>
  a.input === b.input && a.output === b.output && a.cacheRead === b.cacheRead && a.cacheWrite === b.cacheWrite;

/** Records the total of `sessionId`, or forgets it when `counts` is null. Listeners are told only of a real change. */
export function publishSessionTokens(sessionId: string, counts: TokenCounts | null): void {
  const known = totals.get(sessionId);
  if (counts === null || sameCounts(counts, ZERO_COUNTS)) {
    if (known === undefined) return;
    totals.delete(sessionId);
  } else {
    if (known !== undefined && sameCounts(known, counts)) return;
    totals.set(sessionId, counts);
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The total published for `sessionId`, or null while there is none (nothing used, or not loaded yet). */
export function useSessionTokenTotal(sessionId: string | null): TokenCounts | null {
  return useSyncExternalStore(subscribe, () => (sessionId ? totals.get(sessionId) ?? null : null));
}
