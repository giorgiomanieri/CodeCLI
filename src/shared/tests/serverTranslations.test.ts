import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { i18n } from '@/modules/i18n';
import { readApiErrorMessage } from '@/shared/api';
import { translateServerText } from '@/shared/utils';

const readBundle = (language: string, namespace: string) => i18n.getResourceBundle(language, namespace) as Record<string, string>;
const readPlaceholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('server text translations', () => {
  it.each(['apiErrors', 'serverText'])('%s has the same keys and placeholders in the five languages', (namespace) => {
    const english = readBundle('en', namespace);
    for (const language of ['fr', 'es', 'de', 'it']) {
      const translated = readBundle(language, namespace);
      expect(Object.keys(translated)).toEqual(Object.keys(english));
      for (const [key, text] of Object.entries(english)) {
        expect(readPlaceholders(translated[key]), `${language}.${key}`).toEqual(readPlaceholders(text));
      }
    }
  });

  // serverText is matched by its English wording: a text reworded only on the server would silently stop being translated.
  it('every English server text is still written in the server', () => {
    const source = readdirSync('server', { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(ts|js)$/.test(name) && !/tests[\\/]/.test(name))
      .map((name) => readFileSync(join('server', name), 'utf8'))
      .join('\n')
      .replace(/['"`]\s*\+\s*['"`]/g, '')
      .replace(/\\(['"`])/g, '$1')
      // plugin-git.service.ts builds both messages from one template.
      .replace(/Could not \$\{action\} the plugin:/g, 'Could not install the plugin: Could not update the plugin:');
    const missing = Object.values(readBundle('en', 'serverText'))
      .flatMap((text) => text.split(/\{\{\w+\}\}|\n/))
      .filter((part) => part.trim().length > 3 && !source.includes(part.trim()));
    expect(missing).toEqual([]);
  });

  it('translates a server error in Italian and falls back to the server text', async () => {
    const body = { error: { code: 'CLONE_TARGET_ALREADY_EXISTS', message: 'Directory "demo" already exists.', params: { name: 'demo' } } };
    expect(readApiErrorMessage(body)).toBe('Directory "demo" already exists.');

    await i18n.changeLanguage('it');
    expect(readApiErrorMessage(body)).toBe(readBundle('it', 'apiErrors').CLONE_TARGET_ALREADY_EXISTS.replace('{{name}}', 'demo'));
    expect(readApiErrorMessage({ error: { ...body.error, params: undefined } })).toBe('Directory "demo" already exists.');
    expect(readApiErrorMessage({ error: { code: 'SOMETHING_NEW', message: 'Something new' } })).toBe('Something new');
    expect(readApiErrorMessage({ error: 'Voice backend unreachable: ECONNREFUSED' })).toBe('Servizio vocale non raggiungibile: ECONNREFUSED');
  });

  it('matches the most specific template and leaves unknown text alone', async () => {
    await i18n.changeLanguage('it');
    expect(translateServerText('Pinned to Opus 5.5, the current Opus release.')).toBe('Fissato su Opus 5.5, la versione attuale di Opus.');
    expect(translateServerText('Pinned to Sonnet 4.6.')).toBe('Fissato su Sonnet 4.6.');
    expect(translateServerText('segmentation fault')).toBe('segmentation fault');
  });
});
