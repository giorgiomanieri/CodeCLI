import assert from 'node:assert/strict';

import { expect, test } from 'vitest';

import {
  DEFAULT_APPEARANCE,
  FONT_CHOICES,
  PALETTES,
  PALETTE_IDS,
  buildCssVariables,
  contrastRatio,
  hexToHsl,
  normalizeAppearance,
} from '@/shared/appearance';

const withPrefs = (patch: Partial<typeof DEFAULT_APPEARANCE>) => ({ ...DEFAULT_APPEARANCE, ...patch });

test('paletteFollowsThemeMode: every palette has a light and a dark variant that differ', () => {
  for (const id of PALETTE_IDS) {
    const prefs = withPrefs({ palette: id });
    const light = buildCssVariables(prefs, false, 1);
    const dark = buildCssVariables(prefs, true, 1);

    assert.equal(light['--background'], PALETTES[id].light.background);
    assert.equal(dark['--background'], PALETTES[id].dark.background);
    assert.notEqual(light['--background'], dark['--background'], id);
    assert.notEqual(light['--foreground'], dark['--foreground'], id);
  }
});

test('accentSetsPrimaryAndRing: the accent becomes primary and ring as h s% l%', () => {
  const vars = buildCssVariables(withPrefs({ accent: '#1a3d8f' }), false, 1);

  assert.equal(vars['--primary'], hexToHsl('#1a3d8f'));
  assert.equal(vars['--ring'], vars['--primary']);
  assert.match(vars['--primary'], /^\d+(\.\d)? \d+(\.\d)?% \d+(\.\d)?%$/);
  assert.equal(hexToHsl('#ff0000'), '0 100% 50%');
});

test('without an accent the palette keeps its own primary', () => {
  const vars = buildCssVariables(DEFAULT_APPEARANCE, false, 1);
  assert.equal(vars['--primary'], PALETTES.avorio.light.primary);
});

test('accentForegroundMeetsContrast: text on the accent is dark or light, whichever reads at >= 4.5', () => {
  const onYellow = buildCssVariables(withPrefs({ accent: '#ffe680' }), false, 1);
  const onBlue = buildCssVariables(withPrefs({ accent: '#1a3d8f' }), false, 1);

  assert.equal(onYellow['--primary-foreground'], '0 0% 8%');
  assert.equal(onBlue['--primary-foreground'], '0 0% 100%');
  assert.ok(contrastRatio('#ffe680', '#141414') >= 4.5);
  assert.ok(contrastRatio('#1a3d8f', '#ffffff') >= 4.5);

  // Mid tones and extremes: the chosen side always clears 4.5 for these.
  for (const accent of ['#ffffff', '#000000', '#e11d48', '#16a34a', '#facc15', '#6366f1']) {
    const foreground = buildCssVariables(withPrefs({ accent }), false, 1)['--primary-foreground'];
    const hex = { '0 0% 8%': '#141414', '0 0% 0%': '#000000', '0 0% 100%': '#ffffff' }[foreground] as string;
    assert.ok(contrastRatio(accent, hex) >= 4.5, accent);
  }
});

test('every palette has an amber warning token, applied as --warning, lighter on dark', () => {
  for (const id of PALETTE_IDS) {
    const prefs = withPrefs({ palette: id });
    const light = buildCssVariables(prefs, false, 1);
    const dark = buildCssVariables(prefs, true, 1);
    assert.match(light['--warning'], /^\d+(\.\d+)? \d+(\.\d+)?% \d+(\.\d+)?%$/, id);
    assert.equal(light['--warning'], PALETTES[id].light.warning);
    assert.equal(dark['--warning'], PALETTES[id].dark.warning);
    assert.ok(parseFloat(dark['--warning'].split(' ')[2]) > parseFloat(light['--warning'].split(' ')[2]), id);
  }
});

test('fonts become variables, sizes are multiplied by the device scale, terminal size is not', () => {
  const vars = buildCssVariables(DEFAULT_APPEARANCE, false, 1.25);

  assert.equal(vars['--font-size-ui'], '17.5px');
  assert.equal(vars['--font-size-chat'], '20px');
  assert.match(vars['--font-ui'], /Inter/);
  assert.match(vars['--font-chat'], /Source Serif 4/);
  assert.match(vars['--font-mono'], /JetBrains Mono/);
  expect(Object.keys(vars)).not.toContain('--font-size-terminal');
});

test('every font choice resolves to a stack with a system fallback', () => {
  for (const [kind, families] of Object.entries(FONT_CHOICES)) {
    for (const family of families) {
      const prefs = normalizeAppearance({ fonts: { [kind]: { family, size: 14 } } });
      const vars = buildCssVariables(prefs, false, 1);
      const key = kind === 'terminal' ? '--font-mono' : `--font-${kind}`;
      assert.match(vars[key], /(sans-serif|serif|monospace)$/, `${kind}/${family}`);
    }
  }
});

test('normalizeAppearance repairs invalid stored values', () => {
  const repaired = normalizeAppearance({
    palette: 'nope',
    accent: 'red',
    fonts: { ui: { family: 'Comic Sans', size: 999 }, chat: { size: 'big' } },
  });

  assert.equal(repaired.palette, 'avorio');
  assert.equal(repaired.accent, null);
  assert.equal(repaired.fonts.ui.family, 'Inter');
  assert.equal(repaired.fonts.ui.size, 24);
  assert.deepEqual(repaired.fonts.chat, DEFAULT_APPEARANCE.fonts.chat);
  assert.deepEqual(normalizeAppearance(undefined), DEFAULT_APPEARANCE);
});
