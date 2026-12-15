import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';

import { LLMProviderLogo } from '@/shared/ui';
import type { ConversationSearchResults, LLMProvider, SearchProgress } from '@/shared/types';

function HighlightedSnippet({ snippet, highlights }: { snippet: string; highlights: { start: number; end: number }[] }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const highlight of highlights) {
    if (highlight.start > cursor) parts.push(snippet.slice(cursor, highlight.start));
    parts.push(
      <mark key={highlight.start} className="rounded-sm bg-yellow-200 px-0.5 text-foreground dark:bg-yellow-800">
        {snippet.slice(highlight.start, highlight.end)}
      </mark>,
    );
    cursor = highlight.end;
  }
  if (cursor < snippet.length) parts.push(snippet.slice(cursor));
  return <span className="block break-words text-xs leading-relaxed text-muted-foreground">{parts}</span>;
}

type SidebarMessageResultsProps = {
  results: ConversationSearchResults | null;
  isSearching: boolean;
  progress: SearchProgress | null;
  onResultClick: (projectId: string | null, sessionId: string, provider: string, messageTimestamp?: string | null, messageSnippet?: string | null) => void;
  t: TFunction;
};

/** Rendered by SidebarContent under the projects while the search also reads the messages: where the text was found. */
export default function SidebarMessageResults({ results, isSearching, progress, onResultClick, t }: SidebarMessageResultsProps) {
  return (
    <section className="mt-2 border-t border-border/60 px-2 pt-2" aria-live="polite" aria-labelledby="message-results-heading">
      <div className="flex items-center justify-between gap-2 px-1 py-0.5 text-[12.5px] text-muted-foreground">
        <h2 id="message-results-heading" className="font-semibold">{t('search.conversationContents')}</h2>
        <span className="text-[11px] tabular-nums">
          {isSearching
            ? progress ? `${progress.scannedProjects}/${progress.totalProjects}` : t('search.searching')
            : t('search.matches', { count: results?.totalMatches ?? 0 })}
        </span>
      </div>
      {results?.results.map((projectResult) => projectResult.sessions.map((session) => {
        const provider = session.provider || session.matches[0]?.provider || 'claude';
        return (
          <button
            key={`${projectResult.projectId ?? projectResult.projectName}-${session.sessionId}`}
            type="button"
            className="flex w-full items-start gap-2 rounded-md px-1 py-1.5 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onResultClick(
              projectResult.projectId,
              session.sessionId,
              provider,
              session.matches[0]?.timestamp,
              session.matches[0]?.snippet,
            )}
          >
            <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center">
              <LLMProviderLogo provider={provider as LLMProvider} className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">{session.sessionSummary}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{projectResult.projectDisplayName}</span>
              {session.matches.map((match, index) => (
                <HighlightedSnippet key={index} snippet={match.snippet} highlights={match.highlights} />
              ))}
            </span>
          </button>
        );
      }))}
    </section>
  );
}
