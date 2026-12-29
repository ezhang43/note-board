import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Safari before 16.4 (older iPhones) can't read a pattern that looks behind itself: one anywhere in the app's
// files stops the whole app from opening there, so none may be used (match the character before instead).
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

it('no pattern in the app looks behind itself, which would leave a blank page on older iPhones', () => {
  const found = files(join(process.cwd(), 'src')).filter((f) => /\(\?<[=!]/.test(readFileSync(f, 'utf8')));
  expect(found).toEqual([]);
});
