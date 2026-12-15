import { useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { CHAT_WIDTHS, backgroundKey, type ChatBackgroundSetting, type ChatWidth } from '@/shared/appearance';
import ChatBackgroundControls from '@/shared/components/ChatBackgroundControls';
import ContextMenu from '@/shared/components/ContextMenu';
import { useAppearance } from '@/shared/context/AppearanceContext';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import { cn } from '@/shared/utils';

/** Selected text, links, pictures and touch keep the browser's own menu, with its Copy and Save. */
function isOnPlainChat(event: MouseEvent): boolean {
  const target = event.target as Element;
  // A dialog opened from the chat is its child in React only.
  return event.currentTarget.contains(target)
    && (event.nativeEvent as PointerEvent).pointerType !== 'touch'
    && !target.closest('a, img, video, audio')
    && !window.getSelection()?.toString();
}

type ChatOwner = { sessionId: string | null; projectId: string | null };

const SCOPES = ['session', 'project', 'all'] as const;
type Scope = (typeof SCOPES)[number];

function ChatPropertiesDialog({ sessionId, projectId, onClose }: ChatOwner & { onClose: () => void }) {
  const { t } = useTranslation('settings');
  const { prefs, setPrefs, chatWidth, setChatWidth } = useAppearance();
  const keys: Record<Scope, string | null> = {
    session: sessionId && backgroundKey('session', sessionId),
    project: projectId && backgroundKey('project', projectId),
    all: null,
  };
  const scopes = SCOPES.filter((candidate) => candidate === 'all' || keys[candidate]);
  const [scope, setScope] = useState<Scope>(scopes[0]);
  const key = keys[scope];
  const own = key ? prefs.ownBackgrounds[key] : undefined;
  // Without one of its own, a scope starts from what it shows now: the wider one's.
  const ofProject = scope === 'session' && keys.project ? prefs.ownBackgrounds[keys.project] : undefined;
  const value = own ?? ofProject ?? prefs.chatBackground;

  const change = (patch: Partial<ChatBackgroundSetting>) => {
    const next = { ...value, ...patch };
    setPrefs(key ? { ownBackgrounds: { ...prefs.ownBackgrounds, [key]: next } } : { chatBackground: next });
  };
  const removeOwn = () => {
    setPrefs({ ownBackgrounds: Object.fromEntries(Object.entries(prefs.ownBackgrounds).filter(([candidate]) => candidate !== key)) });
  };

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto p-6">
        <DialogTitle>{t('chatProperties.title')}</DialogTitle>
        <h3 className="text-lg font-semibold text-foreground">{t('chatProperties.title')}</h3>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium text-foreground">{t('appearanceSettings.chatBackground.title')}</span>
          {scopes.length > 1 && (
            <div role="radiogroup" aria-label={t('appearanceSettings.chatBackground.title')} className="flex rounded-lg bg-muted p-0.5">
              {scopes.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  role="radio"
                  aria-checked={scope === candidate}
                  onClick={() => setScope(candidate)}
                  className={cn('rounded-md px-3 py-1.5', scope === candidate ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
                >
                  {t(`chatProperties.scopes.${candidate}`)}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-3 rounded-xl border border-border">
          {/* Remounted with the scope, so that a failed upload's message does not follow. */}
          <ChatBackgroundControls key={scope} value={value} onChange={change} />
        </div>
        {own && (
          <p className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            {t(`chatProperties.hasOwn.${scope}`)}
            <Button variant="outline" size="sm" onClick={removeOwn}>{t('chatProperties.removeOwn')}</Button>
          </p>
        )}
        <label className="mt-5 flex items-center justify-between gap-4 text-sm font-medium text-foreground">
          {t('appearanceSettings.device.chatWidth.label')}
          <select
            value={chatWidth}
            onChange={(event) => setChatWidth(event.target.value as ChatWidth)}
            className="w-36 rounded-lg border border-input bg-card p-2 text-sm font-normal text-foreground"
          >
            {(Object.keys(CHAT_WIDTHS) as ChatWidth[]).map((width) => (
              <option key={width} value={width}>{t(`appearanceSettings.device.chatWidth.options.${width}`)}</option>
            ))}
          </select>
        </label>
        <div className="mt-6 flex justify-end"><Button onClick={onClose}>{t('chatProperties.done')}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/** Wraps the chat, adding a right-click menu that opens its properties. Rendered by ChatInterface around its column. */
export default function ChatProperties({ sessionId, projectId, children }: ChatOwner & { children: ReactNode }) {
  const { t } = useTranslation('settings');
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <ContextMenu
        menuLabel={t('chatProperties.title')}
        shouldOpen={isOnPlainChat}
        opensOnLongPress={false}
        items={[{ key: 'properties', label: t('chatProperties.open'), icon: SlidersHorizontal, onSelect: () => setIsOpen(true) }]}
      >
        {children}
      </ContextMenu>
      {isOpen && <ChatPropertiesDialog sessionId={sessionId} projectId={projectId} onClose={() => setIsOpen(false)} />}
    </>
  );
}
