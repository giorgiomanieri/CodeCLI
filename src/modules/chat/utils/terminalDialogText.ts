/**
 * The texts Claude Code's own dialogs are known to show, each with its `terminalDialog.known`
 * key. The TUI only speaks English: a text listed here is shown in the app's language, any other
 * one as the terminal wrote it. `(?<value>…)` is the part that is not translated.
 */
const KNOWN_TEXTS: Array<[pattern: RegExp, key: string]> = [
  [/^Let's get started\.$/, 'letsGetStarted'],
  [/^Choose the text style that looks best with your terminal.*$/, 'themeQuestion'],
  [/^Auto \(match terminal\)$/, 'themeAuto'],
  [/^Dark mode$/, 'themeDark'],
  [/^Light mode$/, 'themeLight'],
  [/^Dark mode \(colorblind-friendly\)$/, 'themeDarkColorblind'],
  [/^Light mode \(colorblind-friendly\)$/, 'themeLightColorblind'],
  [/^Dark mode \(ANSI colors only\)$/, 'themeDarkAnsi'],
  [/^Light mode \(ANSI colors only\)$/, 'themeLightAnsi'],
  [/^Accessing workspace:$/, 'accessingWorkspace'],
  [/^Quick safety check: Is this a project you created or one you trust\?.*$/, 'trustQuestion'],
  [/^Claude Code'll be able to read, edit, and execute files here\. This is your home folder.*$/, 'trustHomeScope'],
  [/^Claude Code'll be able to read, edit, and execute files here\.$/, 'trustScope'],
  [/^Files here can run code and change settings without asking\..*$/, 'trustRisk'],
  [/^Yes, I trust this folder$/, 'yesTrust'],
  [/^No, exit$/, 'noExit'],
  [/^WARNING: Claude Code running in Bypass Permissions mode$/, 'bypassTitle'],
  [/^(?:In Bypass Permissions mode, Claude Code will not ask for your approval|This mode should only be used in a sandboxed).*$/, 'bypassScope'],
  [/^By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode\..*$/, 'bypassResponsibility'],
  [/^Yes, I accept$/, 'yesAccept'],
  [/^Detected a custom API key in your environment.*$/, 'apiKeyFound'],
  [/^No \(recommended\)$/, 'noRecommended'],
  [/^Allow external CLAUDE\.md file imports\?$/, 'externalImports'],
  [/^This project's CLAUDE\.md (?:or \.claude\/rules )?imports files outside the current working directory\..*$/, 'externalImportsRisk'],
  [/^Yes, allow external imports$/, 'allowImports'],
  [/^No, disable external imports$/, 'denyImports'],
  [/^New MCP server found in this project: (?<value>.+)$/, 'mcpFound'],
  [/^MCP servers may execute code or access system resources\..*$/, 'mcpRisk'],
  [/^Use this MCP server$/, 'mcpUse'],
  [/^Use this and all future MCP servers in this project$/, 'mcpUseAll'],
  [/^Continue without using this MCP server$/, 'mcpSkip'],
  [/^Resuming the full session uses a lot of your usage limits\..*$/, 'resumeCost'],
  [/^Resume from summary.*$/, 'resumeSummary'],
  [/^Resume full session as-is$/, 'resumeFull'],
  [/^(?:Do you want|Would you like) to proceed\?$/, 'proceed'],
  [/^Do you want to allow this connection\?$/, 'allowConnection'],
  [/^Yes, and don't ask again for (?<value>.+)$/, 'yesDontAskAgain'],
  [/^Yes, and auto-accept edits$/, 'yesAutoAccept'],
  [/^Yes, and manually approve edits$/, 'yesManual'],
  [/^No, and tell Claude what to do differently.*$/, 'noTellClaude'],
  [/^No, keep planning$/, 'noKeepPlanning'],
  [/^Press Enter to continue.*$/, 'pressEnter'],
  [/^Yes$/, 'yes'],
  [/^No(?: \(esc\))?$/, 'no'],
];

/** The free answer Claude Code adds to the options of every AskUserQuestion, and to no other dialog: it is typed in the terminal. */
export const isTypedAnswerOption = (label: string): boolean => /^Type something/.test(label);

/** A text of a terminal dialog in the app's language; unknown texts come back unchanged. */
export function translateTerminalText(
  text: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const line = text.replace(/\s+/g, ' ').trim();
  for (const [pattern, key] of KNOWN_TEXTS) {
    const match = line.match(pattern);
    if (match) {
      return t(`terminalDialog.known.${key}`, { value: match.groups?.value ?? '', interpolation: { escapeValue: false } });
    }
  }
  return text;
}
