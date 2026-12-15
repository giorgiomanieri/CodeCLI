import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ChatBackgroundSetting } from '@/shared/appearance';
import ChatBackground from '@/shared/components/ChatBackground';
import { Button } from '@/shared/ui';
import { uploadChatBackground } from '@/shared/uploadChatBackground';

const SLIDERS = ['imageTransparency', 'columnOpacity'] as const;

type ChatBackgroundControlsProps = { value: ChatBackgroundSetting; onChange: (patch: Partial<ChatBackgroundSetting>) => void };

/**
 * The picture behind the chat, how much it fades and how solid the text column
 * is, with a preview. Rendered by the appearance settings, for all chats, and
 * by the chat's properties, also for one session.
 */
export default function ChatBackgroundControls({ value, onChange }: ChatBackgroundControlsProps) {
  const { t } = useTranslation('settings');
  const fileInput = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setIsUploading(true);
    setHasFailed(false);
    try {
      onChange({ image: await uploadChatBackground(file) });
    } catch (error) {
      console.error('[Appearance] The chat background could not be stored:', error);
      setHasFailed(true);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="space-y-5 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="font-medium text-foreground">{t('appearanceSettings.chatBackground.image.label')}</div>
        <div className="flex flex-wrap gap-2">
          {value.image && (
            <Button variant="outline" size="sm" onClick={() => onChange({ image: null })}>
              {t('appearanceSettings.chatBackground.remove')}
            </Button>
          )}
          <Button size="sm" disabled={isUploading} onClick={() => fileInput.current?.click()}>
            {t(`appearanceSettings.chatBackground.${isUploading ? 'uploading' : 'choose'}`)}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label={t('appearanceSettings.chatBackground.image.label')}
            onChange={(event) => {
              void choose(event.target.files?.[0]);
              // The same file can be chosen again after a failure.
              event.target.value = '';
            }}
          />
        </div>
      </div>
      {hasFailed && <p role="alert" className="text-destructive">{t('appearanceSettings.chatBackground.error')}</p>}
      {value.image && SLIDERS.map((name) => {
        const label = t(`appearanceSettings.chatBackground.${name}.label`);
        return (
          <div key={name} className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="font-medium text-foreground">{label}</div>
              <div className="text-muted-foreground">{t(`appearanceSettings.chatBackground.${name}.description`)}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={value[name]}
                onChange={(event) => onChange({ [name]: Number(event.target.value) })}
                aria-label={label}
                className="w-28 touch-manipulation accent-primary sm:w-36"
              />
              <span className="w-10 text-right tabular-nums text-foreground">{value[name]}%</span>
            </div>
          </div>
        );
      })}
      {value.image && (
        <div className="relative isolate h-32 overflow-hidden rounded-lg border border-border bg-background">
          <ChatBackground background={value} columnClassName="max-w-[60%]" />
          <p className="mx-auto flex h-full max-w-[60%] items-center px-4 font-serif text-foreground">
            {t('appearanceSettings.fonts.chat.preview')}
          </p>
        </div>
      )}
    </div>
  );
}
