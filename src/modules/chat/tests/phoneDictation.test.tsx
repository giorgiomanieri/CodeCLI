import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import { MobileChatContext } from '@/modules/chat/context/MobileChatContext';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';

type Props = ComponentProps<typeof ChatComposer>;
type Bridge = { postMessage: (message: string) => void; onmessage: ((event: { data: string }) => void) | null };

const bridge: Bridge = { postMessage: vi.fn(), onmessage: null };

const show = (isMobile: boolean, onVoiceTranscript = vi.fn()) => {
  const props = {
    pendingPermissionRequests: [], activity: null, isLoading: false, permissionMode: 'default', availablePermissionModes: ['default'],
    providerLabel: 'Claude', effort: 'medium', availableEffortOptions: [], model: 'm', availableModelOptions: [], modelsLoading: false,
    tokenBudget: null, hasInput: false, isDragActive: false, queuedDraft: null, backgroundSendPrompt: null, scheduledMessages: [],
    attachedFiles: [], attachmentRejections: [], filteredFiles: [], selectedFileIndex: -1, filteredCommands: [], selectedCommandIndex: -1,
    frequentCommands: [], getRootProps: () => ({}), getInputProps: () => ({}), renderInputWithMentions: (text: string) => text,
    inputHighlightRef: createRef(), textareaRef: createRef(), input: '', placeholder: '', onInputChange: vi.fn(), onVoiceTranscript,
  } as unknown as Props;
  render(
    <UiPreferencesProvider>
      <MobileChatContext.Provider value={isMobile}><ChatComposer {...props} /></MobileChatContext.Provider>
    </UiPreferencesProvider>,
  );
  return onVoiceTranscript;
};
const microphones = () => screen.queryAllByRole('button', { name: 'Voice input' }).length;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  bridge.onmessage = null;
});

test('in a browser there is no microphone without a voice service', () => {
  show(true);
  expect(microphones()).toBe(0);
});

test('in the Android app the microphone is in the row and writes what the phone understood', () => {
  vi.stubGlobal('codecliDictation', bridge);
  const onVoiceTranscript = show(true);
  expect(microphones()).toBe(1);

  fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
  expect(bridge.postMessage).toHaveBeenCalledTimes(1);
  bridge.onmessage?.({ data: ' ciao mondo ' });
  expect(onVoiceTranscript).toHaveBeenCalledWith('ciao mondo');
});

test('a dictation given up writes nothing', () => {
  vi.stubGlobal('codecliDictation', bridge);
  const onVoiceTranscript = show(true);
  fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
  bridge.onmessage?.({ data: '' });
  expect(onVoiceTranscript).not.toHaveBeenCalled();
});
