import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BUILD_ONLY, DEV_ONLY, cspPolicy, inlineScripts, scriptHash, withCsp } from './csp';
import { goatcounterLoader } from './goatcounter';
import { AUTH_DOMAIN } from '../src/sync/firebaseProject';

// Job 11: the Content Security Policy on every page.

const parse = (policy: string) =>
  Object.fromEntries(policy.split('; ').map((d) => {
    const [name, ...sources] = d.split(' ');
    return [name, sources];
  }));

describe('Content Security Policy', () => {
  const built = parse(cspPolicy({ dev: false, inline: [goatcounterLoader] }));
  const dev = parse(cspPolicy({ dev: true, inline: [goatcounterLoader] }));

  it('never lets the built site run inline or eval-made scripts, except the ones it was built with (by hash)', () => {
    expect(built['script-src']).not.toContain("'unsafe-inline'");
    expect(built['script-src']).not.toContain("'unsafe-eval'");
    expect(dev['script-src']).not.toContain("'unsafe-eval'");
    expect(built['script-src']).toContain(scriptHash(goatcounterLoader));
    expect(built['script-src'].filter((s: string) => s.startsWith("'sha256-"))).toHaveLength(1);
  });

  it('lets pages reach the calendar helper only when its address is set at build time (owner decision 2026-11-20)', () => {
    expect(built['connect-src'].some((s: string) => s.includes('workers.dev'))).toBe(false);
    const withHelper = parse(cspPolicy({ dev: false, helper: 'https://calendar-helper.example.workers.dev/' }));
    // Its origin only, in requests only.
    expect(withHelper['connect-src']).toContain('https://calendar-helper.example.workers.dev');
    for (const [name, sources] of Object.entries(withHelper))
      if (name !== 'connect-src') expect((sources as string[]).some((s) => s.includes('workers.dev'))).toBe(false);
    expect(parse(cspPolicy({ dev: false, helper: '' }))).toEqual(parse(cspPolicy({ dev: false })));
    // A bad address stops the build rather than widening the policy.
    expect(() => cspPolicy({ dev: false, helper: 'https://*.workers.dev' })).toThrow();
    expect(() => cspPolicy({ dev: false, helper: 'http://evil.example' })).toThrow();
  });

  it('allows no script host by wildcard or whole scheme, and no plugins or base changes', () => {
    for (const p of [built, dev]) {
      expect(p['script-src'].some((s: string) => s === 'https:' || s === '*' || s.includes('*'))).toBe(false);
      expect(p['connect-src'].some((s: string) => s === 'https:' || s === '*')).toBe(false);
      expect(p['object-src']).toEqual(["'none'"]);
      expect(p['base-uri']).toEqual(["'self'"]);
      expect(p['default-src']).toEqual(["'self'"]);
    }
  });

  it('allows what sign-in, sync, the calendar, the fonts and the Anthropic API use', () => {
    expect(built['script-src']).toEqual(
      expect.arrayContaining(['https://apis.google.com/js/api.js', 'https://apis.google.com/_/scs/', 'https://accounts.google.com/gsi/client']),
    );
    // Not the whole of Google's shared hosts (their other scripts and endpoints could run or be reached).
    expect(built['script-src']).not.toContain('https://apis.google.com');
    expect(built['connect-src']).not.toContain('https://www.googleapis.com');
    expect(built['connect-src']).toEqual(
      expect.arrayContaining([
        'https://identitytoolkit.googleapis.com',
        'https://securetoken.googleapis.com',
        'https://firestore.googleapis.com',
        'https://www.googleapis.com/calendar/v3/',
        'https://fonts.googleapis.com',
        'https://fonts.gstatic.com',
        'https://api.anthropic.com',
      ]),
    );
    expect(built['frame-src']).toContain('https://note-board-a672a.firebaseapp.com');
    // Owner decision 2026-11-12: the person's own key calls Anthropic's API from the browser. Exactly that
    // address, in requests only: no other Anthropic host, no wildcard, and nowhere else in the policy.
    expect(built['connect-src'].filter((s: string) => s.includes('anthropic'))).toEqual(['https://api.anthropic.com']);
    expect(dev['connect-src'].filter((s: string) => s.includes('anthropic'))).toEqual(['https://api.anthropic.com']);
    for (const [name, sources] of Object.entries(built))
      if (name !== 'connect-src') expect((sources as string[]).join(' '), name).not.toContain('anthropic');
    // Owner decision 2026-11-11: pictures over https only.
    expect(built['img-src']).not.toContain('http:');
  });

  it('the sign-in frame is the Firebase project the app signs in with (one place sets it)', () => {
    expect(built['frame-src']).toContain(`https://${AUTH_DOMAIN}`);
    expect(readFileSync('src/sync/firebase.ts', 'utf8')).toMatch(/authDomain: AUTH_DOMAIN\b/);
  });

  it('the built policy is the dev one without the dev-only sources and with the build-only ones', () => {
    for (const name of Object.keys(built)) {
      const devMinus = dev[name].filter((s: string) => !(DEV_ONLY[name] ?? []).includes(s));
      const builtMinus = built[name].filter((s: string) => !(BUILD_ONLY[name] ?? []).includes(s) && !s.startsWith("'sha256-"));
      expect(builtMinus, name).toEqual(devMinus);
    }
    expect(Object.keys(dev)).toEqual(Object.keys(built));
  });

  it('puts the tag right after <meta charset>, before any script or stylesheet, with the page’s inline scripts hashed', () => {
    const html = '<html><head><meta charset="utf-8" /><link rel="stylesheet" href="x.css"><script>a()</script></head><body><script type="module" src="/m.js"></script></body></html>';
    expect(inlineScripts(html)).toEqual(['a()']);
    // Only a real src attribute makes a script external, not data-src.
    expect(inlineScripts('<script data-src="x">b()</script><script async src="y.js"></script>')).toEqual(['b()']);
    const out = withCsp(html, false);
    const at = out.indexOf('http-equiv="Content-Security-Policy"');
    expect(at).toBeGreaterThan(out.indexOf('<meta charset'));
    expect(at).toBeLessThan(out.indexOf('<link'));
    expect(out).toContain(scriptHash('a()'));
    expect(() => withCsp('<html><head></head></html>', false)).toThrow();
  });

  it('hashes an inline script as the browser reads it: a Windows (CRLF) checkout gives the same hash', () => {
    // The HTML parser turns CRLF and a lone CR into LF before the script's text is hashed.
    const lf = '<meta charset="utf-8" /><script>\n  a();\n  b();\n</script>';
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(withCsp(crlf, false)).toContain(scriptHash('\n  a();\n  b();\n'));
    expect(withCsp(lf.replace(/\n/g, '\r'), false)).toContain(scriptHash('\n  a();\n  b();\n'));
  });

  it('keeps GoatCounter out of `npm run dev`', () => {
    expect(JSON.stringify(dev)).not.toMatch(/gc\.zgo\.at|goatcounter/);
    expect(built['script-src']).toContain('https://gc.zgo.at/count.js');
  });

  it('narrows the Content Security Policy on public board pages (no Anthropic, Calendar, Auth frame, or GoatCounter)', () => {
    const pubHtml = '<!doctype html><html lang="en" data-public-page="1"><head><meta charset="utf-8" /></head><body></body></html>';
    const out = withCsp(pubHtml, false, 'https://calendar-helper.example.workers.dev/');
    const match = out.match(/content="([^"]+)"/);
    expect(match).not.toBeNull();
    const pub = parse(match![1]);
    expect(pub['connect-src']).toContain('https://firestore.googleapis.com');
    expect(pub['connect-src']).not.toContain('https://api.anthropic.com');
    expect(pub['connect-src']).not.toContain('https://www.googleapis.com/calendar/v3/');
    expect(pub['connect-src']).not.toContain('https://identitytoolkit.googleapis.com');
    expect(pub['connect-src']).not.toContain('https://busyants.goatcounter.com');
    expect(pub['connect-src']).not.toContain('https://calendar-helper.example.workers.dev');
    expect(pub['frame-src']).not.toContain(`https://${AUTH_DOMAIN}`);
    expect(pub['frame-src']).toContain('https://www.youtube-nocookie.com');
    expect(pub['script-src']).toEqual(["'self'"]);
  });
});
