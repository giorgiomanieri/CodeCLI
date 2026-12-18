import assert from 'node:assert/strict';

import { render } from '@testing-library/react';
import { test, vi } from 'vitest';

import AgentsSettingsTab from '@/modules/settings/tabs/agents-settings/AgentsSettingsTab';
import type { ProviderAuthStatus } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/modules/mcp', () => ({ McpServers: () => null }));
vi.mock('@/modules/skills', () => ({ ProviderSkills: () => null }));
vi.mock('@/modules/settings/tabs/agents-settings/sections/content/AccountContent', () => ({ default: () => <p>account</p> }));

/**
 * The settings page scrolls as a whole. A scroll box of the tab's own catches the first swipe and moves
 * a few pixels only, and only the next swipe scrolls the page: on phones it felt intermittent.
 */
test('the agents tab has no scroll box of its own', () => {
  const status = { authenticated: true } as ProviderAuthStatus;
  const { container } = render(
    <AgentsSettingsTab
      providerAuthStatus={{ claude: status, cursor: status, codex: status, opencode: status }}
      onProviderLogin={() => undefined}
      claudePermissions={{ skipPermissions: false, allowedTools: [], disallowedTools: [] }}
      onClaudePermissionsChange={() => undefined}
      cursorPermissions={{ skipPermissions: false, allowedCommands: [], disallowedCommands: [] }}
      onCursorPermissionsChange={() => undefined}
      codexPermissionMode="default"
      onCodexPermissionModeChange={() => undefined}
      projects={[]}
    />,
  );
  // A negative bottom margin pushes the tab past the page's padding, which then scrolls by that much.
  // overflow-x-auto stays allowed: the tab strip scrolls sideways.
  const scrollBoxes = [...container.querySelectorAll('[class]')]
    .map((element) => element.getAttribute('class') ?? '')
    .filter((names) => /(^|\s)(md:)?(-m[by]-\d|overflow-(hidden|auto|scroll|y-(auto|scroll|hidden)|x-hidden))(\s|$)/.test(names));
  assert.deepEqual(scrollBoxes, []);
});
