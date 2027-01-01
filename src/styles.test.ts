import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import postcss from 'postcss';
import { expect, test } from 'vitest';

/** Reads src/styles.css and every stylesheet it @imports, in cascade order. */
function loadStylesheets(entry = 'src/styles.css'): { file: string; css: string }[] {
  const dir = dirname(entry);
  const text = readFileSync(entry, 'utf8');
  const sheets: { file: string; css: string }[] = [];
  for (const match of text.matchAll(/^@import\s+['"]([^'"]+)['"];/gm)) {
    const file = join(dir, match[1]);
    sheets.push({ file, css: readFileSync(file, 'utf8') });
  }
  return sheets.length > 0 ? sheets : [{ file: entry, css: text }];
}

test('src/styles.css imports every partial in src/styles/', () => {
  const imported = loadStylesheets().map((s) => s.file.replace(/\\/g, '/'));
  const onDisk = readdirSync('src/styles')
    .filter((f) => f.endsWith('.css'))
    .map((f) => `src/styles/${f}`);
  expect(imported.length).toBeGreaterThan(0);
  expect([...imported].sort()).toEqual([...onDisk].sort());
});

// A rule written inside another rule, without `&`, means "a descendant of the parent": a hover rule like
// `.tb-button { .tb-button:hover {...} }` becomes `.tb-button .tb-button:hover` and never matches anything.
test('every rule nested in another rule starts with &', () => {
  const bad: string[] = [];
  let rulesChecked = 0;
  for (const { file, css } of loadStylesheets()) {
    const root = postcss.parse(css);
    root.walkRules((rule) => {
      rulesChecked++;
      if (rule.parent?.type === 'rule' && !rule.selector.trimStart().startsWith('&')) {
        bad.push(`${file}:${rule.source?.start?.line}: ${rule.selector}`);
      }
    });
  }
  expect(rulesChecked).toBeGreaterThan(0);
  expect(bad).toEqual([]);
});

// Build rule 6: every color is a CSS variable. The find highlights used to hold their colors directly.
test('the find highlight rules use color variables, not literal colors', () => {
  const bad: string[] = [];
  let findDeclsChecked = 0;
  for (const { file, css } of loadStylesheets()) {
    const root = postcss.parse(css);
    root.walkDecls((decl) => {
      const rule = decl.parent;
      if (rule?.type !== 'rule' || !/find-(mark|target|current)/.test((rule as postcss.Rule).selector)) return;
      findDeclsChecked++;
      if (/#[0-9a-f]{3,8}\b|rgba?\(/i.test(decl.value)) bad.push(`${file}:${decl.source?.start?.line}: ${decl.prop}: ${decl.value}`);
    });
  }
  expect(findDeclsChecked).toBeGreaterThan(0);
  expect(bad).toEqual([]);
});


// One scale of corners (owner request, 2026-12-26): what floats over the board looked like it came from different apps
// with 8, 10, 12 and 14px corners side by side.
test('everything that floats takes its corners from the radius variables', () => {
  const bad: string[] = [];
  let checked = 0;
  for (const { file, css } of loadStylesheets()) {
    postcss.parse(css).walkRules((rule) => {
      const last = (prop: string) => rule.nodes.filter((n) => n.type === 'decl' && n.prop === prop).at(-1);
      const shadow = last('box-shadow');
      const radius = last('border-radius');
      if (shadow?.type !== 'decl' || radius?.type !== 'decl' || !/--shadow-(pop|modal|lift)/.test(shadow.value)) return;
      checked++;
      if (!/var\(--radius-/.test(radius.value) && radius.value !== 'inherit') bad.push(`${file}:${radius.source?.start?.line}: ${rule.selector} ${radius.value}`);
    });
  }
  expect(checked).toBeGreaterThan(15);
  expect(bad).toEqual([]);
});

// One scale of depth (owner request, 2026-12-26): a drop shadow written by hand in a rule, instead of taken from the
// --shadow-* variables in tokens.css, is how the app came to have some fifteen slightly different ones.
test('every drop shadow comes from the shadow variables', () => {
  const bad: string[] = [];
  let checked = 0;
  for (const { file, css } of loadStylesheets()) {
    if (file.endsWith('tokens.css')) continue;
    postcss.parse(css).walkDecls('box-shadow', (decl) => {
      checked++;
      // Each shadow in the list, without the commas inside color functions. A ring or a line (no blur) is not a drop shadow.
      const parts = decl.value.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, (m) => m.replaceAll(',', ' ')).split(',');
      for (const part of parts) {
        const [, , blur] = part.replace(/\binset\b/, '').trim().split(/\s+/);
        const drops = !part.includes('inset') && /^[\d.]+px$/.test(blur ?? '') && parseFloat(blur) > 0;
        if (drops && !part.includes('var(--shadow-ink)')) bad.push(`${file}:${decl.source?.start?.line}: ${part.trim()}`);
      }
    });
  }
  expect(checked).toBeGreaterThan(20);
  expect(bad).toEqual([]);
});

// The Visualizer takes the app's own look (owner request, 2026-12-30: "more cozy and tied to the theme of the app overall"):
// every color in it comes from the theme, so it follows the color theme and dark mode by itself.
test('the Visualizer has no colors of its own', () => {
  const { css } = loadStylesheets().find((s) => s.file.endsWith('visualizer.css'))!;
  const bad: string[] = [];
  postcss.parse(css).walkDecls((decl) => {
    if (decl.prop.startsWith('--') || /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(decl.value)) bad.push(`${decl.source?.start?.line}: ${decl.prop}: ${decl.value}`);
  });
  expect(bad).toEqual([]);
});
