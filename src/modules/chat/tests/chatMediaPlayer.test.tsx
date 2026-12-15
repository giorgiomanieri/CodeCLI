import assert from 'node:assert/strict';

import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, test } from 'vitest';
import type { ReactNode } from 'react';

import '@/modules/i18n';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';
import ChatMediaPlayer from '@/modules/chat/transcript/ChatMediaPlayer';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { collectMessageMedia, extractMedia } from '@/modules/chat/utils/messageMediaPaths';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';
import type { ChatMessage } from '@/shared/types';

/**
 * Audio and video a reply names get the browser's own player under the row:
 * local files through the session media route, web links as they are.
 */

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
});

const reply = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  type: 'assistant',
  content,
  timestamp: '2026-12-14T10:00:00.000Z',
  ...extra,
});

const inSession = (node: ReactNode) => (
  <UiPreferencesProvider>
    <TranscriptSessionContext.Provider value={{ sessionId: 'session-1' }}>{node}</TranscriptSessionContext.Provider>
  </UiPreferencesProvider>
);

const renderReply = (message: ChatMessage) => render(inSession(
  <MessageComponent message={message} prevMessage={null} createDiff={() => []} provider="claude" />,
));

describe('media found in a message', () => {
  test('local Windows and POSIX paths, backticks, links and direct URLs', () => {
    assert.deepEqual(
      extractMedia('Vedi C:\\audio\\voce.mp3, `D:/My Clips/demo.webm`, [clip](out/a.mp4) e https://example.com/x/b.m4a?t=1 oppure /tmp/c.FLAC.'),
      [
        { kind: 'audio', path: 'C:\\audio\\voce.mp3', remote: false },
        { kind: 'video', path: 'D:/My Clips/demo.webm', remote: false },
        { kind: 'video', path: 'out/a.mp4', remote: false },
        { kind: 'audio', path: 'https://example.com/x/b.m4a?t=1', remote: true },
        { kind: 'audio', path: '/tmp/c.FLAC', remote: false },
      ],
    );
  });

  test('other extensions, longer names and images are not media', () => {
    assert.deepEqual(extractMedia('a.png notes.txt song.mp3.bak clip.mp4x https://example.com/page'), []);
  });

  test('a tool call names its file argument, once', () => {
    const media = collectMessageMedia(reply('', {
      isToolUse: true,
      toolInput: { file_path: 'C:/rec/take.wav' },
      toolResult: { content: 'Salvato C:/rec/take.wav', isError: false },
    } as Partial<ChatMessage>));
    assert.deepEqual(media, [{ kind: 'audio', path: 'C:/rec/take.wav', remote: false }]);
  });
});

describe('the player', () => {
  test('rendersAudioPlayerForMp3Path: a local mp3 gets native controls served by the session media route', () => {
    const { container, getByRole } = renderReply(reply('Registrato in C:/rec/voce.mp3'));

    const audio = container.querySelector('audio');
    assert.ok(audio);
    assert.equal(audio.controls, true);
    assert.equal(audio.getAttribute('preload'), 'metadata');
    const url = new URL(audio.getAttribute('src') ?? '', 'http://localhost');
    assert.equal(url.pathname, '/api/session-images/media');
    assert.equal(url.searchParams.get('sessionId'), 'session-1');
    assert.equal(url.searchParams.get('path'), 'C:/rec/voce.mp3');
    getByRole('group', { name: 'Audio and video players' });
    getByRole('link', { name: 'Download' });
    assert.equal(container.querySelector('video'), null);
  });

  test('remoteMediaWaitsForClick: a web link makes no media element, and so no request, until clicked', () => {
    const { container, getByRole } = renderReply(reply('Guarda [la demo](https://example.com/media/demo.mp4)'));

    assert.equal(container.querySelector('audio, video'), null);
    fireEvent.click(getByRole('button', { name: 'Load demo.mp4 from example.com' }));
    assert.ok(container.querySelector('video'));
  });

  test('rendersVideoPlayerForMp4Link: a direct link to an mp4 plays from its own URL once loaded', () => {
    const { container, getByText, getByRole } = renderReply(reply('Guarda [la demo](https://example.com/media/demo.mp4)'));
    fireEvent.click(getByRole('button', { name: /Load demo\.mp4/ }));

    const video = container.querySelector('video');
    assert.ok(video);
    assert.equal(video.getAttribute('src'), 'https://example.com/media/demo.mp4');
    assert.equal(video.controls, true);
    assert.equal(video.hasAttribute('playsinline'), true);
    assert.equal(video.getAttribute('preload'), 'metadata');
    getByText('demo.mp4');
  });

  test('noAutoplay: nothing starts by itself', () => {
    const { container } = renderReply(reply('C:/rec/voce.mp3 e out/demo.mp4'));

    const elements = container.querySelectorAll('audio, video');
    assert.equal(elements.length, 2);
    for (const element of elements) {
      assert.equal(element.hasAttribute('autoplay'), false);
      assert.equal((element as HTMLMediaElement).autoplay, false);
    }
  });

  test('showsErrorRowWhenMediaFails: a file that cannot load becomes a notice naming it', () => {
    const { container, getByText, queryByRole } = renderReply(reply('Registrato in C:/rec/voce.mp3'));

    fireEvent.error(container.querySelector('audio') as HTMLElement);

    getByText('Cannot play voce.mp3');
    // The reply's own text shows the path too, as a clickable one.
    getByText('C:/rec/voce.mp3', { selector: 'span' });
    assert.equal(container.querySelector('audio'), null);
    assert.equal(queryByRole('link', { name: 'Download' }), null);
  });

  test('respectsPreviewsPreference: turning previews off hides the players', () => {
    writeUserPreference('uiPreferences', { chatImagePreviews: false });

    const { container } = renderReply(reply('Registrato in C:/rec/voce.mp3 e https://example.com/demo.mp4'));

    assert.equal(container.querySelector('audio, video'), null);
  });

  test('waits for the reply to finish streaming', () => {
    const { container } = renderReply(reply('Registrato in C:/rec/voce.mp3', { isStreaming: true }));

    assert.equal(container.querySelector('audio'), null);
  });

  test('the component alone: name and download link', () => {
    const { getByRole, getByText } = render(
      <ChatMediaPlayer kind="video" src="/v.mp4" name="v.mp4" path="out/v.mp4" />,
    );

    assert.equal(getByRole('link', { name: 'Download' }).getAttribute('download'), 'v.mp4');
    getByText('v.mp4');
  });
});
