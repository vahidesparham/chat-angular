import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = 'dist/chat';
const read = (file) => readFileSync(file, 'utf8');
const pkg = JSON.parse(read(join(root, 'package.json')));
assert.equal(pkg.name, '@gtalk/chat-angular');
assert.equal(pkg.version, JSON.parse(read('package.json')).version);
assert.equal(pkg.private, true);

// Angular 14 also emits Rollup maps independently of the TypeScript settings.
// Only change the generated output, leaving the development sources intact.
for (const file of new Set([pkg.fesm2015, pkg.fesm2020])) {
  assert.match(file, /^fesm(?:2015|2020)\/gtalk-chat-angular\.mjs$/);
  const path = join(root, file);
  writeFileSync(path, read(path).replace(/^\/\/# sourceMappingURL=.*$/gm, ''));
}
writeFileSync(join(root, '.npmignore'), '*.map\n');

const files = new Set();
function inspect(prefix = '') {
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const file = prefix + entry.name;
    assert(!entry.isSymbolicLink(), 'Unexpected link in chat package');
    if (entry.isDirectory()) {
      inspect(file + '/');
      continue;
    }
    assert(
      /^(?:package\.json|NOTICE\.md|README\.md|\.npmignore|(?:lib\/)?[\w.-]+\.d\.ts)$/.test(file) ||
      /^(?:esm2020|fesm2015|fesm2020)\/(?:lib\/)?[\w.-]+\.mjs(?:\.map)?$/.test(file) ||
      /^assets\/(?:[\w.-]+\/)*(?:[\w.-]+\.(?:png|webp|svg|LICENSE\.txt)|emoji-(?:assets|catalog)\.json)$/.test(file),
      'Unexpected file in chat package: ' + file
    );
    files.add(file);
  }
}
inspect();
for (const file of [
  'NOTICE.md', 'index.d.ts', 'assets/icons.svg', 'assets/emoji-catalog.json', 'assets/emoji-assets.json',
  'assets/phosphor.LICENSE.txt', 'assets/telegram-web-k.LICENSE.txt',
  'assets/emoji-catalog.LICENSE.txt', 'assets/emoji/fluent-emoji.LICENSE.txt',
])
  assert(files.has(file), 'Missing package file: ' + file);
