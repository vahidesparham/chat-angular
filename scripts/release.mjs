import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const version = read('projects/chat/package.json').version;
const tag = 'v' + version;
const lock = read('package-lock.json');
assert.equal(process.argv.length, 2, 'Run npm run release using the committed package version');
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
for (const manifest of [read('package.json'), lock, lock.packages['']])
  assert.equal(manifest.version, version, 'Workspace, lockfile and library versions must match');

function sourceCommit() {
  assert.equal(git('branch', '--show-current'), 'main', 'Release from main');
  assert.equal(git('status', '--porcelain'), '', 'Commit pending source changes before releasing');
  return git('rev-parse', 'HEAD');
}
const source = sourceCommit();
const refs = new Map(
  git('ls-remote', '--refs', 'origin', 'refs/heads/main', 'refs/heads/release', 'refs/tags/' + tag)
    .split('\n').map(line => line.split('\t').reverse())
);
assert(!refs.has('refs/tags/' + tag) && !git('tag', '--list', tag), tag + ' already exists');
const main = refs.get('refs/heads/main');
const previous = refs.get('refs/heads/release');
if (main) git('merge-base', '--is-ancestor', main, source);
if (previous) git('fetch', '--no-tags', 'origin', 'refs/heads/release');

// Keep the source checkout and its index intact. Stage only files npm would install.
execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'bundle'], { stdio: 'inherit' });
const [pkg] = JSON.parse(execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', './dist/chat', '--ignore-scripts', '--dry-run', '--json',
], { encoding: 'utf8' }));
assert.equal(pkg.name, '@gtalk/chat-angular');
assert.equal(pkg.version, version);
assert(pkg.files.some(file => file.path === 'package.json'));
assert(!pkg.files.some(file => file.path.endsWith('.map')));
const output = resolve('dist/chat');
mkdirSync('.local', { recursive: true });
const temp = mkdtempSync(resolve('.local/release-'));
const env = {
  ...process.env,
  GIT_DIR: git('rev-parse', '--absolute-git-dir'),
  GIT_WORK_TREE: output,
  GIT_INDEX_FILE: join(temp, 'index'),
};
let tree;
try {
  const options = { cwd: output, env, encoding: 'utf8' };
  execFileSync('git', ['-c', 'core.autocrlf=false', '--literal-pathspecs', 'add', '-f',
    '--pathspec-from-file=-', '--pathspec-file-nul'], {
    ...options, input: pkg.files.map(file => file.path).join('\0') + '\0',
  });
  tree = execFileSync('git', ['write-tree'], options).trim();
} finally {
  rmSync(temp, { recursive: true, force: true });
}
assert.equal(sourceCommit(), source, 'Source changed during packaging');
const commit = git('commit-tree', tree, ...(previous ? ['-p', previous] : []),
  '-m', pkg.name + ' ' + tag, '-m', 'Source commit ' + source);
git('push', '--atomic', '--no-follow-tags', 'origin',
  source + ':refs/heads/main', commit + ':refs/heads/release', commit + ':refs/tags/' + tag);
git('tag', tag, commit);
console.log('Released', pkg.name, tag, commit);
