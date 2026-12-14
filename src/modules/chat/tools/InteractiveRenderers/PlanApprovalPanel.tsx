import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardListIcon } from 'lucide-react';

import type { PermissionPanelProps } from '@/shared/types';
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle,
} from '@/modules/chat/composer/Confirmation';
import { MarkdownContent } from '@/modules/chat/tools/ContentRenderers/MarkdownContent';

/** Told to Claude when the user asks to keep planning without saying why. */
export const KEEP_PLANNING_MESSAGE = "L'utente vuole continuare a pianificare";

/**
 * Registered by chat's PermissionRequestsBanner as the panel for the
 * terminal's ExitPlanMode: shows the plan, then approves it or sends Claude
 * back to planning with the user's text.
 */
export const PlanApprovalPanel: React.FC<PermissionPanelProps> = ({ request, onDecision, onDeferToTerminal }) => {
  const { t } = useTranslation();
  const [feedback, setFeedback] = useState('');
  const input = request.input && typeof request.input === 'object' ? (request.input as Record<string, unknown>) : {};
  const plan = typeof input.plan === 'string' ? input.plan : '';

  // Claude Code 2.1.346 approves a plan only when the hook hands the tool input back.
  const approve = () => onDecision(request.requestId, { allow: true, updatedInput: input });
  const keepPlanning = () => onDecision(request.requestId, { allow: false, message: feedback.trim() || KEEP_PLANNING_MESSAGE });

  return (
    <Confirmation approval="pending">
      <ConfirmationTitle className="flex items-start gap-3">
        <ClipboardListIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <ConfirmationRequest>
          <span className="font-medium text-foreground">{t('chat:planApproval.title')}</span>
        </ConfirmationRequest>
      </ConfirmationTitle>

      {plan && (
        <div className="mt-2 max-h-80 overflow-auto rounded-md border bg-muted/30 p-3">
          <MarkdownContent content={plan} className="prose prose-sm max-w-none dark:prose-invert" />
        </div>
      )}

      <textarea
        value={feedback}
        onChange={(event) => setFeedback(event.target.value)}
        aria-label={t('chat:planApproval.feedbackLabel')}
        placeholder={t('chat:planApproval.feedbackPlaceholder')}
        rows={2}
        className="mt-2 w-full resize-y rounded-md border bg-background p-2 text-sm text-foreground placeholder:text-muted-foreground"
      />

      <ConfirmationActions>
        <ConfirmationAction variant="outline" onClick={keepPlanning}>
          {t('chat:planApproval.keepPlanning')}
        </ConfirmationAction>
        {onDeferToTerminal && (
          <ConfirmationAction variant="outline" onClick={onDeferToTerminal}>
            {t('chat:terminalHooks.answerInTerminal')}
          </ConfirmationAction>
        )}
        <ConfirmationAction variant="default" onClick={approve}>
          {t('chat:planApproval.approve')}
        </ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
  );
};
