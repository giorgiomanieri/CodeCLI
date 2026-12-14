import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { test } from 'vitest';

import enAuth from '@/modules/i18n/locales/en/auth.json';
import enCommon from '@/modules/i18n/locales/en/common.json';
import enSidebar from '@/modules/i18n/locales/en/sidebar.json';
import itAuth from '@/modules/i18n/locales/it/auth.json';
import itCommon from '@/modules/i18n/locales/it/common.json';
import itSidebar from '@/modules/i18n/locales/it/sidebar.json';
import { getPageTitle } from '@/shared/utils';

const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.json'), 'utf8')) as {
  name: string;
  short_name: string;
};

// The name the user sees is CodeCLI everywhere (CloudCLI only where it names the original project).
test('the key texts name CodeCLI', () => {
  assert.deepEqual(
    {
      pageTitle: getPageTitle(null, null),
      manifest: [manifest.name, manifest.short_name],
      sidebar: [enSidebar.app.title, itSidebar.app.title],
      loading: [enCommon.mainContent.loading, itCommon.mainContent.loading],
      signIn: [enAuth.login.description, itAuth.login.description],
    },
    {
      pageTitle: 'CodeCLI',
      manifest: ['CodeCLI', 'CodeCLI'],
      sidebar: ['CodeCLI', 'CodeCLI'],
      loading: ['Loading CodeCLI', 'Caricamento CodeCLI'],
      signIn: ['Sign in to your CodeCLI self-hosted account', 'Accedi al tuo account CodeCLI self-hosted'],
    },
  );
});
