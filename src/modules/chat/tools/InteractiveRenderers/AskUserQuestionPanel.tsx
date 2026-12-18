import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMobileChat } from '@/modules/chat/context/MobileChatContext';
import { useRecentImages } from '@/modules/chat/context/RecentImagesContext';
import SessionImagePreviews from '@/modules/chat/transcript/SessionImagePreviews';
import { questionDisplayText, selectQuestionImages } from '@/modules/chat/utils/questionImages';
import type { PermissionPanelProps,Question } from '@/shared/types';

/** Stable fallback so the memoized handlers below are not invalidated on every
 *  render by a fresh `[]` literal when a request carries no questions. */
const NO_QUESTIONS: Question[] = [];

/**
 * Whether a request wants its answers as one list of picked labels per
 * question (OpenCode's question tool) instead of Claude's answer strings keyed
 * by question text. Such a request is also dismissed rather than skipped.
 */
const wantsLabelLists = (context: unknown): boolean =>
  Boolean(context && typeof context === 'object'
    && (context as Record<string, unknown>).answerFormat === 'label-lists');

/**
 * Registered by chat's PermissionRequestsBanner as the permission panel for
 * AskUserQuestion requests, so the user answers the model's questions inline.
 * On a phone it covers the screen until it is answered or minimized. Below the
 * question are the images it is about (questionImages.ts).
 */
export const AskUserQuestionPanel: React.FC<PermissionPanelProps> = ({
  request,
  agentLabel,
  onDecision,
  onDeferToTerminal,
  onInsertText,
}) => {
  const { t } = useTranslation();
  const input = request.input as { questions?: Question[] } | undefined;
  const questions: Question[] = input?.questions ?? NO_QUESTIONS;
  const answersAsLabelLists = wantsLabelLists(request.context);

  const [currentStep, setCurrentStep] = useState(0);
  const [selections, setSelections] = useState<Map<number, Set<string>>>(() => new Map());
  const [otherTexts, setOtherTexts] = useState<Map<number, string>>(() => new Map());
  const [otherActive, setOtherActive] = useState<Map<number, boolean>>(() => new Map());
  const [mounted, setMounted] = useState(false);
  // On a phone, puts the question aside to read the chat; the answers so far stay in this component.
  const [minimized, setMinimized] = useState(false);
  const isMobile = useIsMobileChat();
  const recentImages = useRecentImages();

  const containerRef = useRef<HTMLDivElement>(null);
  const otherInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => setMounted(true));
  }, []);

  // Focus the container for keyboard events when step changes
  useEffect(() => {
    if (!otherActive.get(currentStep)) {
      containerRef.current?.focus();
    }
  }, [currentStep, otherActive]);

  useEffect(() => {
    if (otherActive.get(currentStep)) {
      otherInputRef.current?.focus();
    }
  }, [otherActive, currentStep]);

  const toggleOption = useCallback((qIdx: number, label: string, multiSelect: boolean) => {
    setSelections(prev => {
      const next = new Map(prev);
      const current = new Set(next.get(qIdx) || []);
      if (multiSelect) {
        if (current.has(label)) current.delete(label);
        else current.add(label);
      } else {
        current.clear();
        current.add(label);
        setOtherActive(p => { const n = new Map(p); n.set(qIdx, false); return n; });
      }
      next.set(qIdx, current);
      return next;
    });
  }, []);

  const toggleOther = useCallback((qIdx: number, multiSelect: boolean) => {
    setOtherActive(prev => {
      const next = new Map(prev);
      const wasActive = next.get(qIdx) || false;
      next.set(qIdx, !wasActive);
      if (!multiSelect && !wasActive) {
        setSelections(p => { const n = new Map(p); n.set(qIdx, new Set()); return n; });
      }
      return next;
    });
  }, []);

  const setOtherText = useCallback((qIdx: number, text: string) => {
    setOtherTexts(prev => { const next = new Map(prev); next.set(qIdx, text); return next; });
  }, []);

  // The typed answer wraps and the field grows with it, up to a few lines, then
  // scrolls: on one line a long answer ran past the field's edge out of sight.
  const otherValue = otherTexts.get(currentStep) || '';
  useEffect(() => {
    const field = otherInputRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [otherValue, otherActive, currentStep]);

  const buildAnswers = useCallback(() => {
    const answers: Record<string, string> = {};
    questions.forEach((q, idx) => {
      const selected = Array.from(selections.get(idx) || []);
      const isOther = otherActive.get(idx) || false;
      const otherText = (otherTexts.get(idx) || '').trim();
      if (isOther && otherText) selected.push(otherText);
      if (selected.length > 0) answers[q.question] = selected.join(', ');
    });
    return answers;
  }, [questions, selections, otherActive, otherTexts]);

  // Picked labels in option order, then the typed answer, for each question.
  const buildLabelLists = useCallback(() => questions.map((q, idx) => {
    const selected = selections.get(idx) || new Set<string>();
    const labels = q.options.map((option) => option.label).filter((label) => selected.has(label));
    const otherText = (otherTexts.get(idx) || '').trim();
    if (q.custom !== false && otherActive.get(idx) && otherText) labels.push(otherText);
    return labels;
  }), [questions, selections, otherActive, otherTexts]);

  const handleSubmit = useCallback(() => {
    if (answersAsLabelLists) {
      onDecision(request.requestId, { allow: true, updatedInput: { answers: buildLabelLists() } });
      return;
    }
    onDecision(request.requestId, { allow: true, updatedInput: { ...input, answers: buildAnswers() } });
  }, [onDecision, request.requestId, input, buildAnswers, buildLabelLists, answersAsLabelLists]);

  // Claude carries on without answers; a dismissed OpenCode question is
  // rejected, which ends that turn as OpenCode's own Dismiss does.
  const handleSkip = useCallback(() => {
    if (answersAsLabelLists) {
      onDecision(request.requestId, { allow: false });
      return;
    }
    onDecision(request.requestId, { allow: true, updatedInput: { ...input, answers: {} } });
  }, [onDecision, request.requestId, input, answersAsLabelLists]);

  // Keyboard handler for number keys and navigation
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Don't capture keys when typing in the "Other" input
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    const q = questions[currentStep];
    if (!q) return;
    const multi = q.multiSelect || false;
    const optCount = q.options.length;

    // Number keys 1-9 for options
    const num = parseInt(e.key);
    if (!isNaN(num) && num >= 1 && num <= optCount) {
      e.preventDefault();
      toggleOption(currentStep, q.options[num - 1].label, multi);
      return;
    }

    // 0 for "Other"
    if (e.key === '0' && q.custom !== false) {
      e.preventDefault();
      toggleOther(currentStep, multi);
      return;
    }

    // Enter to advance / submit
    if (e.key === 'Enter') {
      e.preventDefault();
      const isLast = currentStep === questions.length - 1;
      if (isLast) handleSubmit();
      else setCurrentStep(s => s + 1);
      return;
    }
  }, [currentStep, questions, toggleOption, toggleOther, handleSubmit]);

  if (questions.length === 0) return null;

  const total = questions.length;
  const isSingle = total === 1;
  const q = questions[currentStep];
  const multi = q.multiSelect || false;
  const selected = selections.get(currentStep) || new Set<string>();
  const isOtherOn = otherActive.get(currentStep) || false;
  const isLast = currentStep === total - 1;
  const isFirst = currentStep === 0;
  const images = selectQuestionImages(questions, currentStep, recentImages);
  const questionText = questionDisplayText(q.question);
  const hasCurrentSelection = selected.size > 0 || (isOtherOn && (otherTexts.get(currentStep) || '').trim().length > 0);

  const questionBlock = (
    <>
      <p className={`whitespace-pre-wrap break-words font-medium text-foreground ${isMobile ? 'text-lg leading-7' : 'text-[14px] leading-snug'}`}>
        {questionText}
      </p>
      {multi && (
        <span className={`text-muted-foreground ${isMobile ? 'text-sm' : 'text-[10px]'}`}>{t('chat:questionCard.selectAll')}</span>
      )}
      {/* The card's own keys (Enter, digits) stay out of the images and of their viewer, whose events bubble here. */}
      <div onKeyDown={(event) => event.stopPropagation()}>
        <SessionImagePreviews
          paths={images.paths}
          hideMissing
          retryMissing
          label={images.source === 'recent' ? t('chat:questionCard.recentImages') : undefined}
        />
      </div>
    </>
  );

  if (isMobile && minimized) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-primary/40 bg-card px-4 py-2 text-left text-card-foreground shadow-sm"
      >
        <span className="min-w-0 flex-1 truncate text-sm">{questionText}</span>
        <span className="shrink-0 text-sm font-semibold text-primary">{t('chat:questionCard.open')}</span>
      </button>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      {...(isMobile ? { role: 'dialog', 'aria-modal': true, 'aria-label': questionText } : {})}
      // Not a portal: a chat hidden behind another tab must take its question with it.
      style={isMobile ? { bottom: 'var(--keyboard-height, 0px)' } : undefined}
      className={isMobile ? 'fixed inset-x-0 top-0 z-50 bg-card outline-none' : `w-full outline-none transition-all duration-500 ease-out ${
        mounted ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
      }`}
    >
      <div className={isMobile
        ? 'flex h-full flex-col bg-card pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-card-foreground'
        : 'relative overflow-hidden rounded-xl border border-primary/40 bg-card text-card-foreground shadow-sm'}
      >
        {/* Accent line */}
        {!isMobile && <div className="absolute bottom-0 left-0 top-0 w-[3px] bg-primary" />}

        {/* Header + Question — compact */}
        <div className="shrink-0 px-4 pb-2 pt-3.5">
          <div className="mb-1.5 flex items-center gap-2.5">
            {/* Question icon */}
            <div className="relative flex-shrink-0">
              <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/10">
                <svg className="h-3.5 w-3.5 text-primary" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827m0 3h.01" />
                </svg>
              </div>
              <div className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-primary" />
            </div>

            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('chat:agentPrompts.needsInput', {
                  agent: agentLabel || 'Claude',
                  defaultValue: '{{agent}} needs your input',
                })}
              </span>
              {q.header && (
                <span className="inline-flex items-center rounded border border-primary/20 bg-primary/10 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wider text-primary">
                  {q.header}
                </span>
              )}
            </div>

            {/* Step counter */}
            {!isSingle && (
              <span className="flex-shrink-0 text-[10px] tabular-nums text-muted-foreground">
                {currentStep + 1}/{total}
              </span>
            )}
            {isMobile && (
              <button
                type="button"
                onClick={() => setMinimized(true)}
                className="-my-2 -mr-2 min-h-11 shrink-0 rounded-lg px-3 text-sm font-medium text-primary"
              >
                {t('chat:questionCard.minimize')}
              </button>
            )}
          </div>

          {/* Progress dots (multi-question) */}
          {!isSingle && (
            <div className="mb-2 flex items-center gap-1">
              {questions.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCurrentStep(i)}
                  className={`h-[3px] rounded-full transition-all duration-300 ${
                    i === currentStep
                      ? 'w-5 bg-primary'
                      : i < currentStep
                        ? 'w-2.5 bg-primary/50'
                        : 'w-2.5 bg-muted'
                  }`}
                />
              ))}
            </div>
          )}

          {!isMobile && questionBlock}
        </div>

        {/* Options — tight spacing; on a phone the question scrolls with them */}
        <div className={isMobile ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4' : 'scrollbar-thin max-h-48 overflow-y-auto px-4 pb-2'}>
          {isMobile && <div className="pb-4">{questionBlock}</div>}
          <div className={isMobile ? 'space-y-2.5' : 'space-y-1'} role={multi ? 'group' : 'radiogroup'} aria-label={questionText}>
            {q.options.map((opt, optIdx) => {
              const isSelected = selected.has(opt.label);
              return (
                <button
                  key={opt.label}
                  type="button"
                  // Ctrl/Cmd+click copies the answer into the chat's text bar, to edit
                  // or extend it there, instead of picking it.
                  onClick={(event) => {
                    if (onInsertText && (event.ctrlKey || event.metaKey)) {
                      onInsertText(questionDisplayText(opt.label));
                      return;
                    }
                    toggleOption(currentStep, opt.label, multi);
                  }}
                  title={onInsertText && !isMobile ? t('chat:questionCard.copyHint', { defaultValue: 'Ctrl+click: copy into the text bar' }) : undefined}
                  className={`group flex w-full items-center gap-2.5 rounded-lg border px-3 ${isMobile ? 'min-h-12 py-3' : 'py-2'} text-left transition-all duration-150 ${
                    isSelected
                      ? 'border-primary/50 bg-primary/10 ring-1 ring-primary/20'
                      : 'border-border hover:border-foreground/20 hover:bg-muted/60'
                  }`}
                >
                  {/* Keyboard hint */}
                  <kbd className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded font-mono text-[10px] transition-all duration-150 ${
                    isSelected
                      ? 'bg-primary font-semibold text-primary-foreground'
                      : 'border border-border bg-muted text-muted-foreground group-hover:border-foreground/20'
                  }`}>
                    {optIdx + 1}
                  </kbd>

                  <div className="min-w-0 flex-1">
                    <div className={`${isMobile ? 'text-base leading-snug' : 'text-[13px] leading-tight'} transition-colors duration-150 ${
                      isSelected
                        ? 'font-medium text-foreground'
                        : 'text-foreground/80'
                    }`}>
                      {questionDisplayText(opt.label)}
                    </div>
                    {opt.description && (
                      <div className={`${isMobile ? 'mt-0.5 text-sm' : 'text-[11px]'} leading-snug transition-colors duration-150 ${
                        isSelected
                          ? 'text-primary/80'
                          : 'text-muted-foreground'
                      }`}>
                        {questionDisplayText(opt.description)}
                      </div>
                    )}
                  </div>

                  {/* Selection check */}
                  {isSelected && (
                    <svg className="h-4 w-4 flex-shrink-0 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                  )}
                </button>
              );
            })}

            {/* "Other" option, unless the question offers its options only */}
            {q.custom !== false && (
              <button
                type="button"
                onClick={() => toggleOther(currentStep, multi)}
                className={`group flex w-full items-center gap-2.5 rounded-lg border px-3 ${isMobile ? 'min-h-12 py-3' : 'py-2'} text-left transition-all duration-150 ${
                  isOtherOn
                    ? 'border-primary/50 bg-primary/10 ring-1 ring-primary/20'
                    : 'border-dashed border-border hover:border-foreground/20 hover:bg-muted/60'
                }`}
              >
                <kbd className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded font-mono text-[10px] transition-all duration-150 ${
                  isOtherOn
                    ? 'bg-primary font-semibold text-primary-foreground'
                    : 'border border-border bg-muted text-muted-foreground group-hover:border-foreground/20'
                }`}>
                  0
                </kbd>
                <span className={`${isMobile ? 'text-base leading-snug' : 'text-[13px] leading-tight'} transition-colors ${
                  isOtherOn
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground'
                }`}>
                  {t('chat:questionCard.other')}
                </span>
                {isOtherOn && (
                  <svg className="ml-auto h-4 w-4 flex-shrink-0 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </button>
            )}

            {/* Other text input — inline */}
            {q.custom !== false && isOtherOn && (
              <div className="pl-[30px] pr-0.5">
                <div className="relative">
                  <textarea
                    ref={otherInputRef}
                    rows={1}
                    value={otherValue}
                    onChange={(e) => setOtherText(currentStep, e.target.value)}
                    onKeyDown={(e) => {
                      // Shift+Enter starts a new line; Enter alone moves on, as before.
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (isLast) handleSubmit();
                        else setCurrentStep(s => s + 1);
                      }
                      // Prevent container keydown from firing
                      e.stopPropagation();
                    }}
                    placeholder={t('chat:misc.typeAnswer')}
                    className={`block max-h-40 w-full resize-none overflow-y-auto whitespace-pre-wrap break-words rounded-lg border-0 bg-background py-1.5 pl-3 pr-14 ${isMobile ? 'py-3 text-base' : 'text-[13px] leading-snug'} text-foreground outline-none ring-1 ring-border transition-shadow duration-200 placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/60`}
                  />
                  <kbd className="pointer-events-none absolute bottom-1.5 right-2 rounded border border-border bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground">
                    {t('chat:questionCard.enterKey')}
                  </kbd>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer — compact */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/40 px-4 py-2 shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleSkip}
              className={`${isMobile ? 'min-h-11 text-sm' : 'text-[11px]'} text-muted-foreground transition-colors hover:text-foreground`}
            >
              {answersAsLabelLists
                ? t('chat:agentPrompts.dismiss', { defaultValue: 'Dismiss' })
                : isSingle ? t('chat:misc.skipOne') : t('chat:misc.skipAll')}
            </button>
            {onDeferToTerminal && (
              <button
                type="button"
                onClick={onDeferToTerminal}
                className={`${isMobile ? 'min-h-11 text-sm' : 'text-[11px]'} text-muted-foreground transition-colors hover:text-foreground`}
              >
                {t('chat:terminalHooks.answerInTerminal')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!isSingle && !isFirst && (
              <button
                type="button"
                onClick={() => setCurrentStep(s => s - 1)}
                className={`inline-flex items-center gap-0.5 rounded-lg ${isMobile ? 'min-h-11 px-3 text-sm' : 'px-2.5 py-1.5 text-[11px]'} font-medium text-muted-foreground transition-all duration-150 hover:bg-muted hover:text-foreground`}
              >
                <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
                {t('chat:questionCard.back')}
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!hasCurrentSelection && !Object.keys(buildAnswers()).length}
                className={`inline-flex items-center gap-1 rounded-lg bg-primary ${isMobile ? 'min-h-11 px-4 text-sm' : 'px-3.5 py-1.5 text-[11px]'} font-semibold text-primary-foreground transition-colors duration-200 hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-30`}
              >
                {t('chat:questionCard.submit')}
                {!isMobile && <span className="ml-0.5 font-mono text-[9px] opacity-70">{t('chat:questionCard.enterKey')}</span>}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCurrentStep(s => s + 1)}
                className={`inline-flex items-center gap-1 rounded-lg bg-primary ${isMobile ? 'min-h-11 px-4 text-sm' : 'px-3.5 py-1.5 text-[11px]'} font-semibold text-primary-foreground transition-colors duration-200 hover:bg-primary/90`}
              >
                {t('chat:questionCard.next')}
                {!isMobile && <span className="ml-0.5 font-mono text-[9px] opacity-70">{t('chat:questionCard.enterKey')}</span>}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
