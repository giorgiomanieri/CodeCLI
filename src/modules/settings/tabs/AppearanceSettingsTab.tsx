import { useTranslation } from 'react-i18next';

import { useUiPreferences, useSetUiPreference } from '@/shared/context/UiPreferencesContext';
import { useTheme } from '@/shared/context/ThemeContext';
import { useAppearance } from '@/shared/context/AppearanceContext';
import {
  CHAT_WIDTHS,
  DEVICE_FONT_SCALE_RANGE,
  FONT_CHOICES,
  PALETTES,
  PALETTE_IDS,
  fontStack,
} from '@/shared/appearance';
import type { ChatWidth, FontKind } from '@/shared/appearance';
import type { ProjectSortOrder, ThemeMode } from '@/shared/types';
import ChatBackgroundControls from '@/shared/components/ChatBackgroundControls';
import { cn } from '@/shared/utils';
import { LanguageSelector } from '@/modules/i18n';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsSection from '@/modules/settings/SettingsSection';
import SettingsToggle from '@/modules/settings/SettingsToggle';

type AppearanceSettingsTabProps = {
  projectSortOrder: ProjectSortOrder;
  onProjectSortOrderChange: (value: ProjectSortOrder) => void;
};

/** The suggested accent colours; `name` is the i18n key under appearanceSettings.accent.colors. */
const ACCENT_SUGGESTIONS = [
  { name: 'blue', hex: '#2563eb' },
  { name: 'violet', hex: '#7c3aed' },
  { name: 'pink', hex: '#db2777' },
  { name: 'orange', hex: '#ea580c' },
  { name: 'green', hex: '#16a34a' },
  { name: 'teal', hex: '#0d9488' },
] as const;

const FONT_KINDS: FontKind[] = ['ui', 'chat', 'terminal'];
const FONT_SIZE_OPTIONS = Array.from({ length: 12 }, (_, index) => 11 + index);

const SELECT_CLASS = 'touch-manipulation rounded-lg border border-input bg-card p-2.5 text-sm text-foreground focus:border-primary focus:ring-1 focus:ring-primary';

/** Rendered by Settings for the "appearance" tab: theme, palette, accent, fonts, chat background, this device's text size and chat width, language and project sorting. */
export default function AppearanceSettingsTab({
  projectSortOrder,
  onProjectSortOrderChange,
}: AppearanceSettingsTabProps) {
  const { t } = useTranslation('settings');
  const { themeMode, setThemeMode, isDarkMode } = useTheme();
  const { prefs, setPrefs, deviceFontScale, setDeviceFontScale, chatWidth, setChatWidth } = useAppearance();
  const preferences = useUiPreferences();
  const setPreference = useSetUiPreference();

  const customAccent = prefs.accent ?? ACCENT_SUGGESTIONS[0].hex;

  return (
    <div className="space-y-8">
      <SettingsSection title={t('appearanceSettings.theme.label')}>
        <SettingsCard>
          <SettingsRow
            label={t('appearanceSettings.theme.label')}
            description={t('appearanceSettings.theme.description')}
          >
            <select
              value={themeMode}
              onChange={(event) => setThemeMode(event.target.value as ThemeMode)}
              aria-label={t('appearanceSettings.theme.label')}
              className={cn(SELECT_CLASS, 'w-full sm:w-36')}
            >
              <option value="light">{t('appearanceSettings.theme.light')}</option>
              <option value="dark">{t('appearanceSettings.theme.dark')}</option>
              <option value="system">{t('appearanceSettings.theme.system')}</option>
            </select>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.palette.title')}>
        <SettingsCard>
          <div className="px-4 py-4">
            <p className="mb-3 text-sm text-muted-foreground">{t('appearanceSettings.palette.description')}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {PALETTE_IDS.map((id) => {
                const tokens = PALETTES[id][isDarkMode ? 'dark' : 'light'];
                const selected = prefs.palette === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    aria-label={t(`appearanceSettings.palette.options.${id}`)}
                    onClick={() => setPrefs({ palette: id })}
                    className={cn(
                      'touch-manipulation rounded-xl border-2 p-2 text-left transition-colors',
                      selected ? 'border-primary' : 'border-border hover:border-muted-foreground',
                    )}
                  >
                    <span
                      className="flex h-12 items-end gap-1 rounded-lg border p-1.5"
                      style={{ background: `hsl(${tokens.background})`, borderColor: `hsl(${tokens.border})` }}
                      aria-hidden="true"
                    >
                      <span className="h-5 w-5 rounded" style={{ background: `hsl(${tokens.card})`, border: `1px solid hsl(${tokens.border})` }} />
                      <span className="h-5 w-5 rounded" style={{ background: `hsl(${tokens.muted})` }} />
                      <span className="h-5 w-5 rounded" style={{ background: `hsl(${tokens.primary})` }} />
                      <span className="ml-auto h-1.5 w-6 rounded-full" style={{ background: `hsl(${tokens.foreground})` }} />
                    </span>
                    <span className="mt-2 block text-sm font-medium text-foreground">
                      {t(`appearanceSettings.palette.options.${id}`)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.accent.title')}>
        <SettingsCard>
          <div className="space-y-3 px-4 py-4">
            <p className="text-sm text-muted-foreground">{t('appearanceSettings.accent.description')}</p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                aria-pressed={prefs.accent === null}
                onClick={() => setPrefs({ accent: null })}
                className={cn(
                  'touch-manipulation rounded-lg border-2 px-3 py-1.5 text-sm text-foreground',
                  prefs.accent === null ? 'border-primary' : 'border-border hover:border-muted-foreground',
                )}
              >
                {t('appearanceSettings.accent.default')}
              </button>
              {ACCENT_SUGGESTIONS.map(({ name, hex }) => {
                const selected = prefs.accent === hex;
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={selected}
                    aria-label={t(`appearanceSettings.accent.colors.${name}`)}
                    onClick={() => setPrefs({ accent: hex })}
                    className={cn(
                      'h-8 w-8 touch-manipulation rounded-full border-2 border-transparent ring-offset-2 ring-offset-card',
                      selected && 'ring-2 ring-foreground',
                    )}
                    style={{ background: hex }}
                  />
                );
              })}
              <input
                type="color"
                value={customAccent}
                onChange={(event) => setPrefs({ accent: event.target.value })}
                aria-label={t('appearanceSettings.accent.custom')}
                className="h-8 w-10 cursor-pointer touch-manipulation rounded border border-input bg-card p-0.5"
              />
            </div>
          </div>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.fonts.title')}>
        <SettingsCard divided>
          {FONT_KINDS.map((kind) => {
            const { family, size } = prefs.fonts[kind];
            const sizes = FONT_SIZE_OPTIONS.includes(size)
              ? FONT_SIZE_OPTIONS
              : [...FONT_SIZE_OPTIONS, size].sort((a, b) => a - b);
            return (
              <div key={kind} className="space-y-3 px-4 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-medium text-foreground">
                    {t(`appearanceSettings.fonts.${kind}.label`)}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={family}
                      onChange={(event) => setPrefs({ fonts: { [kind]: { family: event.target.value } } })}
                      aria-label={t(`appearanceSettings.fonts.${kind}.family`)}
                      className={cn(SELECT_CLASS, 'w-44')}
                    >
                      {FONT_CHOICES[kind].map((choice) => (
                        <option key={choice} value={choice}>{choice === 'Sistema' ? t('appearanceSettings.fonts.system') : choice}</option>
                      ))}
                    </select>
                    <select
                      value={size}
                      onChange={(event) => setPrefs({ fonts: { [kind]: { size: Number(event.target.value) } } })}
                      aria-label={t(`appearanceSettings.fonts.${kind}.size`)}
                      className={cn(SELECT_CLASS, 'w-24')}
                    >
                      {sizes.map((option) => (
                        <option key={option} value={option}>{option}px</option>
                      ))}
                    </select>
                  </div>
                </div>
                <p
                  data-testid={`font-preview-${kind}`}
                  className="truncate rounded-lg bg-muted px-3 py-2 text-foreground"
                  style={{ fontFamily: fontStack(kind, family), fontSize: `${size}px` }}
                >
                  {t(`appearanceSettings.fonts.${kind}.preview`)}
                </p>
              </div>
            );
          })}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.chatBackground.title')}>
        <SettingsCard>
          <ChatBackgroundControls
            value={prefs.chatBackground}
            onChange={(patch) => setPrefs({ chatBackground: { ...prefs.chatBackground, ...patch } })}
          />
          <p className="px-4 pb-4 text-sm text-muted-foreground">{t('chatProperties.hint')}</p>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.device.title')}>
        <SettingsCard>
          <SettingsRow
            label={t('appearanceSettings.device.textSize.label')}
            description={t('appearanceSettings.device.textSize.description')}
          >
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={Math.round(DEVICE_FONT_SCALE_RANGE.min * 100)}
                max={Math.round(DEVICE_FONT_SCALE_RANGE.max * 100)}
                step={5}
                value={Math.round(deviceFontScale * 100)}
                onChange={(event) => setDeviceFontScale(Number(event.target.value) / 100)}
                aria-label={t('appearanceSettings.device.textSize.label')}
                className="w-32 touch-manipulation accent-primary sm:w-40"
              />
              <span className="w-12 text-right text-sm tabular-nums text-foreground">
                {Math.round(deviceFontScale * 100)}%
              </span>
            </div>
          </SettingsRow>
          <SettingsRow
            label={t('appearanceSettings.device.chatWidth.label')}
            description={t('appearanceSettings.device.chatWidth.description')}
          >
            <select
              value={chatWidth}
              onChange={(event) => setChatWidth(event.target.value as ChatWidth)}
              aria-label={t('appearanceSettings.device.chatWidth.label')}
              className={cn(SELECT_CLASS, 'w-full sm:w-36')}
            >
              {(Object.keys(CHAT_WIDTHS) as ChatWidth[]).map((width) => (
                <option key={width} value={width}>{t(`appearanceSettings.device.chatWidth.options.${width}`)}</option>
              ))}
            </select>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('mainTabs.appearance')}>
        <SettingsCard>
          <LanguageSelector />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.projectSorting.label')}>
        <SettingsCard>
          <SettingsRow
            label={t('appearanceSettings.projectSorting.label')}
            description={t('appearanceSettings.projectSorting.description')}
          >
            <select
              value={projectSortOrder}
              onChange={(event) => onProjectSortOrderChange(event.target.value as ProjectSortOrder)}
              className={cn(SELECT_CLASS, 'w-full sm:w-36')}
            >
              <option value="name">{t('appearanceSettings.projectSorting.alphabetical')}</option>
              <option value="date">{t('appearanceSettings.projectSorting.recentActivity')}</option>
            </select>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('appearanceSettings.keepProjectsExpanded.section', { defaultValue: 'Sidebar' })}>
        <SettingsCard>
          <SettingsRow
            label={t('appearanceSettings.keepProjectsExpanded.label', { defaultValue: 'Keep projects expanded' })}
            description={t('appearanceSettings.keepProjectsExpanded.description', { defaultValue: 'Open several projects together and remember them after reloading.' })}
          >
            <SettingsToggle
              checked={preferences.keepProjectsExpanded}
              onChange={(value) => setPreference('keepProjectsExpanded', value)}
              ariaLabel={t('appearanceSettings.keepProjectsExpanded.label', { defaultValue: 'Keep projects expanded' })}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </div>
  );
}
