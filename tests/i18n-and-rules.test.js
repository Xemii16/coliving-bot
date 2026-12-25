import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRINGS } from '../tgcloud/lib/i18n.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tgcloudDir = path.join(rootDir, 'tgcloud');

function walkJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

test('i18n has 100% key parity between English and Ukrainian with non-empty strings', () => {
  const enKeys = Object.keys(STRINGS.en).sort();
  const ukKeys = Object.keys(STRINGS.uk).sort();

  const missingInUk = enKeys.filter((k) => !(k in STRINGS.uk));
  const missingInEn = ukKeys.filter((k) => !(k in STRINGS.en));

  assert.deepEqual(missingInUk, [], `Missing in uk: ${missingInUk.join(', ')}`);
  assert.deepEqual(missingInEn, [], `Missing in en: ${missingInEn.join(', ')}`);

  for (const lang of ['en', 'uk']) {
    for (const [key, val] of Object.entries(STRINGS[lang])) {
      assert.equal(typeof val, 'string', `${lang}.${key} must be string`);
      assert.ok(val.trim().length > 0, `${lang}.${key} must not be empty`);
    }
  }
});

test('all tgcloud modules follow SDK import, no-FK, and no-timer rules', () => {
  const files = walkJsFiles(tgcloudDir);
  assert.ok(files.length >= 12);

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(rootDir, file);

    // Check imports
    const importMatches = src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g);
    for (const m of importMatches) {
      const spec = m[1];
      if (spec === 'sdk' || spec.startsWith('sdk/')) continue;
      assert.ok(
        spec.startsWith('./') || spec.startsWith('../'),
        `${rel}: disallowed non-relative import '${spec}'`,
      );
      assert.ok(
        spec.endsWith('.js'),
        `${rel}: relative import '${spec}' must end with .js`,
      );
      const resolved = path.resolve(path.dirname(file), spec);
      assert.ok(
        resolved.startsWith(tgcloudDir),
        `${rel}: import '${spec}' escapes tgcloud/`,
      );
      assert.ok(
        fs.existsSync(resolved),
        `${rel}: import '${spec}' does not exist`,
      );
    }

    // No timers in V8 isolate runtime
    assert.ok(!/\bsetTimeout\s*\(/.test(src), `${rel}: setTimeout is not allowed in tgcloud`);
    assert.ok(!/\bsetInterval\s*\(/.test(src), `${rel}: setInterval is not allowed in tgcloud`);

    // No foreign keys in schema.js
    if (path.basename(file) === 'schema.js') {
      assert.ok(!/\.references\s*\(/.test(src), 'schema.js must not use .references()');
      assert.ok(!/\bforeignKey\s*\(/.test(src), 'schema.js must not use foreignKey()');
    }
  }
});

test('all static callback_data patterns fit comfortably within Telegram 64-byte limit', () => {
  const files = walkJsFiles(tgcloudDir);
  const sampleMaxId = '999999';
  let checked = 0;

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(rootDir, file);
    const matches = src.matchAll(/callback_data\s*:\s*`([^`]+)`/g);
    for (const m of matches) {
      const expanded = m[1].replace(/\$\{[^}]+\}/g, sampleMaxId);
      const byteLen = Buffer.byteLength(expanded, 'utf8');
      assert.ok(byteLen <= 64, `${rel}: callback_data '${expanded}' is ${byteLen} bytes (> 64)`);
      checked += 1;
    }
  }
  assert.ok(checked >= 30, `Expected to inspect >= 30 callback_data patterns, saw ${checked}`);
});
