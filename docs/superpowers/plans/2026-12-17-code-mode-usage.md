# Code mode usage box Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A box at the top of the "Claude usage" plugin tab with the last 30 days' tokens in Code Mode and in classic mode, the classic-mode estimate for the Code Mode work with its percentage, and a two-bar chart.

**Architecture:** A server module reads Claude's transcripts, keeps a per-file cache keyed by size and mtime, and answers `GET /api/code-mode-usage`. A frontend module renders the box; the plugins module's tab frame shows it above the `claude-usage` plugin.

**Tech Stack:** Express + TypeScript (node:test), React + Tailwind (vitest + Testing Library), i18next.

**Spec:** docs/superpowers/specs/2026-12-17-code-mode-usage-design.md

## Global Constraints
- Backend under `server/modules/code-mode-usage/`, TypeScript, barrel `index.ts`, thin route (backend-module-standards).
- Frontend under `src/modules/code-mode-usage/`, `@/` imports, `type` only, API in `src/shared/api.ts`, commented state (frontend-module-standards).
- Texts in it, en, fr, es, de (`chat.json` namespace? no: `common.json`, key `codeModeUsage`).
- Chart: plain HTML, categorical slots 1–4 of the dataviz palette, validated with its script in light and dark; bars ≤ 24px, 2px gaps, 4px ends; extra segment gray with 45° hatching; legend; tooltip; screen-reader text.

## Review Focus
- A transcript line that is not JSON, or a response with no `usage`: skipped, never fatal.
- The same `message.id` in two files (resumed session, subagent): counted once.
- A transcript that grows while the box is open: re-read on the next request (size/mtime change).
- No Code Mode sessions at all: numbers shown, chart hidden, explanatory line.
- Server error: one quiet line; the plugin below still works.

---

### Task 1: Server module

**Files:**
- Create: `server/modules/code-mode-usage/code-mode-usage.service.ts`, `code-mode-usage.routes.ts`, `index.ts`
- Create: `server/modules/code-mode-usage/tests/code-mode-usage.service.test.ts`
- Modify: `server/index.ts` (mount at `/api/code-mode-usage` behind `authenticateToken`), `.oxlintrc.json` only if lint asks.

**Interfaces — Produces:**
- `countScriptOperations(code: string): number` — matches of `$\``, `$(`, `tools.X(`, `file(...).text|json|lines|slice`, `edit(`, `write(`, `searchTools(`, `describeTool(`.
- `createCodeModeUsageService({ projectsDir: () => string, now: () => number, ... })` with `summary(): Promise<CodeModeUsageSummary>`.
- `CodeModeUsageSummary = { days: 30; codeMode: { sessions: number; tokens: Counts; classicEstimate: number }; classic: { sessions: number; tokens: Counts } }`, `Counts = { input; output; cacheRead; cacheWrite }`.
- Response: `{ success: true, data: CodeModeUsageSummary }`.

- [ ] Step 1: tests in a temp `projects` folder: (a) a session with a REPL call of 3 operations, context 1000 → code mode tokens are the sum, `classicEstimate = total + 2 × 1200`; (b) a session without REPL → classic; (c) a split response (same id, two rows) counts the last row once; (d) the same id in a subagent file counts once; (e) a row older than 30 days is left out; (f) bad JSON lines are skipped; (g) a file that grows is re-read, an unchanged one is not (count reads through an injected `readFile`).
- [ ] Step 2: run `node --test` on it → FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: tests PASS; `npm run typecheck`, `npm run lint`.
- [ ] Step 5: commit.

### Task 2: The box and the chart

**Files:**
- Create: `src/modules/code-mode-usage/CodeModeUsageCard.tsx`, `index.ts`, `tests/codeModeUsageCard.test.tsx`
- Modify: `src/shared/api.ts` (`codeModeUsage: () => get('/api/code-mode-usage')`), `src/modules/plugins/PluginTabContent.tsx` (box above the plugin when `pluginName === 'claude-usage'`), locales it/en/fr/es/de `common.json`.

- [ ] Step 1: tests with a mocked `api.codeModeUsage`: totals and "−66%" shown with `classicEstimate` 3,9e9 vs 1,33e9; the chart's two bars have widths 34% and 100%; no Code Mode sessions → no chart and the empty line; an error → the error line; the plugin tab of another plugin has no box.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement; validate the palette with the dataviz script.
- [ ] Step 4: tests PASS; `npm run test:client`, `npm run build:client`, typecheck, lint.
- [ ] Step 5: look at it in a browser (desktop light/dark, phone width) on the real data; commit.
