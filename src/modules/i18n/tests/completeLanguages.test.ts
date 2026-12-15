import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { i18n } from '@/modules/i18n';
import { COMPLETE_LANGUAGES, detectLanguage, getSelectableLanguages } from '@/modules/i18n/languages';

// The selector promises these languages in full: a text added in English must
// arrive in all of them, or a screen would mix two languages.
const LOCALES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'locales');
const ENGLISH_NAMESPACES = fs.readdirSync(path.join(LOCALES_DIR, 'en')).map(file => path.basename(file, '.json'));

const flatten = (value: object, prefix = ''): [string, string][] =>
  Object.entries(value).flatMap(([key, child]): [string, string][] =>
    child !== null && typeof child === 'object' ? flatten(child, `${prefix}${key}.`) : [[prefix + key, String(child)]]);

/** `{{values}}` and `<tags>` a translation must keep. */
const tokensOf = (text: string): string =>
  (text.match(/\{\{[^}]+\}\}|<\/?\w+\/?>/g) ?? []).map(token => token.replace(/\s/g, '')).sort().join(' ');

describe.each(COMPLETE_LANGUAGES.filter(language => language !== 'en'))('%s', language => {
  test.each(ENGLISH_NAMESPACES)('translates all of %s', namespace => {
    const english = flatten(i18n.getResourceBundle('en', namespace));
    const translated = new Map(flatten(i18n.getResourceBundle(language, namespace) ?? {}));
    expect(english.length).toBeGreaterThan(0);

    const wrong = english.filter(([key, text]) => {
      const translation = translated.get(key);
      return translation === undefined
        || (text.trim() !== '' && translation.trim() === '')
        || tokensOf(translation) !== tokensOf(text);
    });
    expect(wrong.map(([key]) => key)).toEqual([]);
  });
});

test('the selector offers the complete languages, and keeps another one already in use', () => {
  expect(getSelectableLanguages('it').map(language => language.value)).toEqual(['en', 'fr', 'es', 'de', 'it']);
  expect(getSelectableLanguages('ja').map(language => language.value)).toContain('ja');
});

test('before any choice the app follows the browser, or English', () => {
  expect(detectLanguage(['pt-BR', 'de-CH', 'it'])).toBe('de');
  expect(detectLanguage(['ko-KR'])).toBe('en');
});
