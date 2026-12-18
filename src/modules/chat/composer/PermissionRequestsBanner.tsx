import React from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlertIcon } from 'lucide-react';

import type { PendingPermissionRequest } from '@/shared/types';
import { buildClaudeToolPermissionEntry, formatToolInputForDisplay } from '@/modules/chat/utils/chatPermissions';
import { getClaudeSettings } from '@/modules/chat/utils/chatStorage';
import { getPermissionPanel, registerPermissionPanel } from '@/modules/chat/tools/configs/permissionPanelRegistry';
import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import { McpElicitationPanel } from '@/modules/chat/tools/InteractiveRenderers/McpElicitationPanel';
import { PlanApprovalPanel } from '@/modules/chat/tools/InteractiveRenderers/PlanApprovalPanel';
import { MCP_ELICITATION_TOOL_NAME } from '@/shared/constants';
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle,
} from '@/modules/chat/composer/Confirmation';

registerPermissionPanel('AskUserQuestion', AskUserQuestionPanel);
registerPermissionPanel(MCP_ELICITATION_TOOL_NAME, McpElicitationPanel);
// Only a terminal hook's plan reaches the banner: a chat run's plan is filtered out below.
registerPermissionPanel('ExitPlanMode', PlanApprovalPanel);

type PermissionRequestsBannerProps = {
  pendingPermissionRequests: PendingPermissionRequest[];
  /** Name of the agent asking, shown in interactive panels such as the question panel. */
  providerLabel?: string;
  handlePermissionDecision: (
    requestIds: string | string[],
    decision: { allow?: boolean; message?: string; rememberEntry?: string | null; updatedInput?: unknown; deferToTerminal?: boolean; alwaysAllow?: boolean },
  ) => void;
  handleGrantToolPermission: (suggestion: { entry: string; toolName: string }) => { success: boolean };
  /** Split view: brings the hidden terminal back when a hook request is left to the terminal. */
  onShowShell?: () => void;
  /** Adds text to the composer below, for a panel that hands an answer over to be edited there. */
  onInsertText?: (text: string) => void;
};

/** A permission held by Claude Code's PermissionRequest hook in the terminal (split view). */
const isTerminalHookRequest = (request: PendingPermissionRequest): boolean => {
  const context = request.context;
  return Boolean(context && typeof context === 'object' && (context as { source?: unknown }).source === 'terminal-hook');
};

/** Reads a string list from a request's context, or null when the context does not carry it. */
const readContextPatterns = (context: unknown, key: 'always' | 'patterns'): string[] | null => {
  const value = context && typeof context === 'object' ? (context as Record<string, unknown>)[key] : undefined;
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : null;
};

const PatternList = ({ patterns }: { patterns: string[] }) => (
  <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
    {patterns.map((pattern) => (
      <code key={pattern} className="break-all rounded bg-muted px-1 py-0.5 text-xs">{pattern}</code>
    ))}
  </span>
);

/**
 * Rendered by chat's ChatComposer above the input to surface pending tool
 * permission requests and their allow/deny/remember actions.
 *
 * A request whose context lists `always` patterns comes from a provider that
 * remembers approvals itself (OpenCode): "Always allow" answers just that
 * request with the provider's own always, and the patterns it covers are shown
 * beside it. Claude's requests instead build an allow rule here and save it in
 * the Claude settings.
 */
export default function PermissionRequestsBanner({
  pendingPermissionRequests,
  providerLabel,
  handlePermissionDecision,
  handleGrantToolPermission,
  onShowShell,
  onInsertText,
}: PermissionRequestsBannerProps) {
  const { t } = useTranslation();
  // Filter out plan tool requests — they are handled inline by PlanDisplay.
  // A terminal hook's plan request stays: the transcript mirror has no live
  // plan card bound to it.
  const filteredRequests = pendingPermissionRequests.filter(
    (r) => isTerminalHookRequest(r) || (r.toolName !== 'ExitPlanMode' && r.toolName !== 'exit_plan_mode')
  );

  if (!filteredRequests.length) {
    return null;
  }

  return (
    <div className="mb-3 space-y-2">
      {filteredRequests.map((request) => {
        if (isTerminalHookRequest(request)) {
          const deferToTerminal = () => {
            handlePermissionDecision(request.requestId, { deferToTerminal: true });
            onShowShell?.();
          };
          // A question or a plan gets its own card: its answer goes back to
          // the hook as the tool's new input (or as the deny message).
          const HookPanel = getPermissionPanel(request.toolName);
          if (HookPanel) {
            return (
              <HookPanel
                key={request.requestId}
                request={request}
                agentLabel={providerLabel}
                onDecision={handlePermissionDecision}
                onDeferToTerminal={deferToTerminal}
                onInsertText={onInsertText}
              />
            );
          }
          // Any other tool: allow, deny, or allow and keep the rule ("Consenti
          // sempre": the server adds the rule Claude Code would add itself).
          const hookInput = formatToolInputForDisplay(request.input);
          return (
            <Confirmation key={request.requestId} approval="pending">
              <ConfirmationTitle className="flex items-start gap-3">
                <ShieldAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <ConfirmationRequest>
                  <span className="font-medium text-foreground">
                    {t('chat:terminalHooks.permissionTitle', { tool: request.toolName })}
                  </span>
                </ConfirmationRequest>
              </ConfirmationTitle>

              {hookInput && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                    {t('chat:terminalHooks.viewInput')}
                  </summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border bg-muted/50 p-2 text-xs text-muted-foreground">
                    {hookInput}
                  </pre>
                </details>
              )}

              <ConfirmationActions>
                <ConfirmationAction
                  variant="outline"
                  onClick={() => handlePermissionDecision(request.requestId, { allow: false })}
                >
                  {t('chat:terminalHooks.deny')}
                </ConfirmationAction>
                <ConfirmationAction
                  variant="outline"
                  onClick={deferToTerminal}
                >
                  {t('chat:terminalHooks.answerInTerminal')}
                </ConfirmationAction>
                <ConfirmationAction
                  variant="outline"
                  onClick={() => handlePermissionDecision(request.requestId, { allow: true, alwaysAllow: true })}
                >
                  {t('chat:terminalHooks.alwaysAllow')}
                </ConfirmationAction>
                <ConfirmationAction
                  variant="default"
                  onClick={() => handlePermissionDecision(request.requestId, { allow: true })}
                >
                  {t('chat:terminalHooks.allow')}
                </ConfirmationAction>
              </ConfirmationActions>
            </Confirmation>
          );
        }

        const CustomPanel = getPermissionPanel(request.toolName);
        if (CustomPanel) {
          return (
            <CustomPanel
              key={request.requestId}
              request={request}
              agentLabel={providerLabel}
              onDecision={handlePermissionDecision}
              onInsertText={onInsertText}
            />
          );
        }

        const rawInput = formatToolInputForDisplay(request.input);
        const alwaysPatterns = readContextPatterns(request.context, 'always');
        const requestedPatterns = readContextPatterns(request.context, 'patterns') ?? [];
        const permissionEntry = alwaysPatterns ? null : buildClaudeToolPermissionEntry(request.toolName, rawInput);
        const settings = getClaudeSettings();
        const alreadyAllowed = permissionEntry ? settings.allowedTools.includes(permissionEntry) : false;
        const rememberLabel = t(alreadyAllowed ? 'chat:agentPrompts.allowSaved' : 'chat:agentPrompts.allowRemember');
        const matchingRequestIds = permissionEntry
          ? pendingPermissionRequests
              .filter(
                // A terminal hook's request is answered only from its own card.
                (item) =>
                  !isTerminalHookRequest(item)
                  && buildClaudeToolPermissionEntry(item.toolName, formatToolInputForDisplay(item.input)) === permissionEntry,
              )
              .map((item) => item.requestId)
          : [request.requestId];

        return (
          <Confirmation key={request.requestId} approval="pending">
            <ConfirmationTitle className="flex items-start gap-3">
              <ShieldAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <ConfirmationRequest>
                {/* One column beside the icon, so the detail lines stack under the title. */}
                <div className="min-w-0 flex-1">
                  <div>
                    <span className="font-medium text-foreground">{t('chat:agentPrompts.permissionRequired')}</span>
                    <span className="ml-2 text-muted-foreground">
                      {t('chat:agentPrompts.tool')} <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{request.toolName}</code>
                    </span>
                  </div>
                  {alwaysPatterns && requestedPatterns.length > 0 && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      <PatternList patterns={requestedPatterns} />
                    </div>
                  )}
                  {alwaysPatterns && alwaysPatterns.length > 0 && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t('chat:agentPrompts.alwaysAllowCovers', { defaultValue: 'Always allow covers' })}:
                      <PatternList patterns={alwaysPatterns} />
                    </div>
                  )}
                  {permissionEntry && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t('chat:agentPrompts.allowRule')} <code className="rounded bg-muted px-1 py-0.5 text-xs">{permissionEntry}</code>
                    </div>
                  )}
                </div>
              </ConfirmationRequest>
            </ConfirmationTitle>

            {rawInput && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  {t('chat:terminalHooks.viewInput')}
                </summary>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border bg-muted/50 p-2 text-xs text-muted-foreground">
                  {rawInput}
                </pre>
              </details>
            )}

            <ConfirmationActions>
              <ConfirmationAction
                variant="outline"
                onClick={() => handlePermissionDecision(request.requestId, { allow: false, message: t('chat:misc.userDeniedTool') })}
              >
                {t('chat:terminalHooks.deny')}
              </ConfirmationAction>
              {alwaysPatterns ? (
                <ConfirmationAction
                  variant="outline"
                  onClick={() => handlePermissionDecision(request.requestId, { allow: true, rememberEntry: 'always' })}
                >
                  {t('chat:agentPrompts.alwaysAllow', { defaultValue: 'Always allow' })}
                </ConfirmationAction>
              ) : (
                <ConfirmationAction
                  variant="outline"
                  onClick={() => {
                    if (permissionEntry && !alreadyAllowed) {
                      handleGrantToolPermission({ entry: permissionEntry, toolName: request.toolName });
                    }
                    handlePermissionDecision(matchingRequestIds, { allow: true, rememberEntry: permissionEntry });
                  }}
                  disabled={!permissionEntry}
                >
                  {rememberLabel}
                </ConfirmationAction>
              )}
              <ConfirmationAction
                variant="default"
                onClick={() => handlePermissionDecision(request.requestId, { allow: true })}
              >
                {t('chat:agentPrompts.allowOnce')}
              </ConfirmationAction>
            </ConfirmationActions>
          </Confirmation>
        );
      })}
    </div>
  );
}
