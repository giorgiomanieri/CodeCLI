import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FileWarning, Play } from 'lucide-react';

import { api } from '@/shared/api';
import { useOptionalUiPreferences } from '@/shared/context/UiPreferencesContext';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';
import { mediaFileName, type MessageMedia } from '@/modules/chat/utils/messageMediaPaths';

type ChatMediaPlayerProps = {
  kind: 'audio' | 'video';
  src: string;
  name: string;
  /** Shown on the error row; the file name when omitted. */
  path?: string;
};

/**
 * The browser's own audio or video controls for one file, with its name and a
 * download button. Never plays by itself; metadata only is loaded up front. A
 * file that cannot be loaded or decoded turns into a one-line notice naming it.
 */
export default function ChatMediaPlayer({ kind, src, name, path }: ChatMediaPlayerProps) {
  const { t } = useTranslation('chat');
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/60 bg-muted px-2 py-1 text-xs text-muted-foreground" title={path ?? name}>
        <FileWarning className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="shrink-0">{t('mediaPlayer.unplayable', { name })}</span>
        <span className="truncate font-mono">{path ?? name}</span>
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-full flex-col gap-1 sm:max-w-md">
      {kind === 'video' ? (
        <video
          src={src}
          controls
          playsInline
          preload="metadata"
          aria-label={name}
          onError={() => setFailed(true)}
          className="block w-full max-w-full rounded-xl border border-border/50 bg-black"
        />
      ) : (
        <audio src={src} controls preload="metadata" aria-label={name} onError={() => setFailed(true)} className="w-full" />
      )}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title={path ?? name}>{name}</span>
        <a
          href={src}
          download={name}
          className="inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/60"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          {t('mediaPlayer.download')}
        </a>
      </div>
    </div>
  );
}

/**
 * A web link in a reply is not contacted until the user asks: the browser
 * would otherwise reach whatever host the transcript names (preload included).
 */
function RemoteMediaGate({ kind, url, name, host }: { kind: 'audio' | 'video'; url: string; name: string; host: string }) {
  const { t } = useTranslation('chat');
  const [loaded, setLoaded] = useState(false);
  if (loaded) {
    return <ChatMediaPlayer kind={kind} src={url} name={name} path={url} />;
  }
  return (
    <button
      type="button"
      onClick={() => setLoaded(true)}
      title={url}
      className="inline-flex max-w-full items-center gap-1.5 self-start rounded-md border border-border/60 bg-muted px-2 py-1 text-xs text-foreground hover:bg-muted/70 focus:outline-none focus:ring-2 focus:ring-primary/60"
    >
      <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{t('mediaPlayer.loadRemote', { name, host })}</span>
    </button>
  );
}

/**
 * The players for the audio and video a reply or tool call names, under its
 * row. Local files load through the session media route (which only serves
 * files the transcript names); direct web links load as they are. Draws
 * nothing when "Image and media previews" is off, and local files need a session.
 */
export function SessionMediaPlayers({ media }: { media: MessageMedia[] }) {
  const { t } = useTranslation('chat');
  const sessionId = useTranscriptSessionId();
  const preferences = useOptionalUiPreferences();
  if (preferences?.chatImagePreviews === false) {
    return null;
  }
  const playable = media.filter((item) => item.remote || sessionId);
  if (playable.length === 0) {
    return null;
  }
  const hostOf = (url: string) => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  };
  return (
    <div role="group" aria-label={t('mediaPlayer.label')} className="mt-3 flex flex-col gap-3">
      {playable.map((item) => item.remote ? (
        <RemoteMediaGate key={item.path} kind={item.kind} url={item.path} name={mediaFileName(item.path)} host={hostOf(item.path)} />
      ) : (
        <ChatMediaPlayer
          key={item.path}
          kind={item.kind}
          src={api.sessionMediaUrl(sessionId as string, item.path)}
          name={mediaFileName(item.path)}
          path={item.path}
        />
      ))}
    </div>
  );
}
