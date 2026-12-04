import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  autoContrastGuard,
  buildAdminCssVars,
  contrastRatio,
  getAccessibleOnAccent,
} from './themeEngine';

test('autoContrastGuard preserves already accessible RESTAVO light and dark text colors', () => {
  const lightHeading = autoContrastGuard(DEFAULT_LIGHT_TOKENS.heading, DEFAULT_LIGHT_TOKENS.surface);
  assert.equal(lightHeading.adjusted, false);
  assert.ok(lightHeading.ratio >= 4.5);

  const darkHeading = autoContrastGuard(DEFAULT_DARK_TOKENS.heading, DEFAULT_DARK_TOKENS.surface);
  assert.equal(darkHeading.adjusted, false);
  assert.ok(darkHeading.ratio >= 4.5);
});

test('autoContrastGuard corrects low-contrast color on light and dark backgrounds to WCAG AA >= 4.5', () => {
  const washedOnWhite = autoContrastGuard('#D8D8E8', '#FFFFFF', 4.5);
  assert.equal(washedOnWhite.adjusted, true);
  assert.ok(washedOnWhite.ratio >= 4.5);

  const darkOnDark = autoContrastGuard('#252038', '#161124', 4.5);
  assert.equal(darkOnDark.adjusted, true);
  assert.ok(darkOnDark.ratio >= 4.5);
});

test('getAccessibleOnAccent chooses high-contrast foreground for bright and dark accents', () => {
  assert.equal(getAccessibleOnAccent('#7047EB'), '#FFFFFF');
  assert.equal(getAccessibleOnAccent('#FDE047'), '#14121F');
  assert.ok(contrastRatio(getAccessibleOnAccent('#7047EB'), '#7047EB') >= 4.5);
});

test('buildAdminCssVars produces isolated light and dark CSS variables', () => {
  const lightVars = buildAdminCssVars({
    mode: 'light',
    presetId: 'restavo_signature',
    customAccent: '#7047EB',
    lightTokens: DEFAULT_LIGHT_TOKENS,
    darkTokens: DEFAULT_DARK_TOKENS,
  });
  assert.equal(lightVars['--restavo-bg'], '#F7F7F5');
  assert.equal(lightVars['--restavo-surface'], '#FFFFFF');
  assert.equal(lightVars['--restavo-accent'], '#7047EB');

  const darkVars = buildAdminCssVars({
    mode: 'dark',
    presetId: 'strict_cobalt',
    customAccent: '#2563EB',
    lightTokens: DEFAULT_LIGHT_TOKENS,
    darkTokens: DEFAULT_DARK_TOKENS,
  });
  assert.equal(darkVars['--restavo-bg'], '#0E1013');
  assert.equal(darkVars['--restavo-surface'], '#1A1E26');
  assert.equal(darkVars['--restavo-accent'], '#2563EB');
});
