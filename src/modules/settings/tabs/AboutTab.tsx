import { ExternalLink, MessageSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { APP_VERSION, CLOUDCLI_WORDMARK_FONT_FAMILY } from '@/shared/constants';

const ORIGINAL_PROJECT_URL = 'https://github.com/siteboon/claudecodeui';

/**
 * Rendered by Settings for the "about" tab: name, the version of this copy and how
 * to update it. No release server is asked: CodeCLI is updated with git.
 */
export default function AboutTab() {
  const { t } = useTranslation('settings');

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/90 shadow-sm">
          <MessageSquare className="h-5 w-5 text-primary-foreground" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span
              className="text-base font-semibold text-foreground"
              style={{ fontFamily: CLOUDCLI_WORDMARK_FONT_FAMILY }}
            >
              CodeCLI
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              v{APP_VERSION}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('about.tagline')}</p>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">{t('about.updates')}</p>

      <div className="space-y-1 border-t border-border/50 pt-4 text-xs text-muted-foreground/60">
        <p>
          <a
            href={ORIGINAL_PROJECT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
          >
            {t('about.basedOn')}
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </p>
        <p>{t('about.licensed')}</p>
      </div>
    </div>
  );
}
