// Make a clean application from the public demo entry point. No TS aliases,
// project references, linked packages or shared node_modules are used.
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  existsSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const manifest = read('package.json');
const lib = read('projects/chat/package.json');
const file = 'gtalk-chat-angular-' + lib.version + '.tgz';
const root = resolve('.local');
mkdirSync(root, { recursive: true });
const folder = mkdtempSync(join(root, 'consumer14-'));
const write = (name, data) => writeFileSync(join(folder, name), JSON.stringify(data, null, 2) + '\n');
const run = (...args) =>
  execFileSync(process.execPath, args, {
    cwd: folder,
    stdio: 'inherit',
    env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
  });
const npm = (...args) => run(process.env.npm_execpath, ...args, '--no-audit', '--no-fund', '--prefer-offline');
console.log('Angular 14 consumer', folder);
const { dependencies, devDependencies, overrides } = manifest;
delete devDependencies['ng-packagr'];
const app = {
  name: 'angular-chat-consumer',
  version: '1.0.0',
  private: true,
  scripts: { start: 'ng serve demo --host localhost', build: 'ng build demo' },
  dependencies,
  devDependencies,
  overrides,
};
write('package.json', app);
const lock = read('package-lock.json');
Object.assign(lock, { name: app.name, version: app.version });
lock.packages[''] = { name: app.name, version: app.version, dependencies, devDependencies };
write('package-lock.json', lock);
const config = read('tsconfig.json');
delete config.compilerOptions.paths;
config.files = ['src/main.ts'];
write('tsconfig.json', config);
const demo = read('angular.json').projects.demo;
demo.root = '';
demo.sourceRoot = 'src';
Object.assign(demo.architect.build.options, {
  main: 'src/main.ts',
  index: 'src/index.html',
  tsConfig: 'tsconfig.json',
  sourceMap: false,
  assets: [
    { glob: '**/*', input: 'node_modules/@gtalk/chat-angular/assets', output: 'assets/gtalk-chat/' },
    { glob: '**/*', input: 'src/assets', output: 'assets/' },
  ],
});
demo.architect.serve.options.proxyConfig = 'proxy.json';
write('angular.json', { version: 1, projects: { demo } });
mkdirSync(join(folder, 'src'));
for (const name of ['src/main.ts', 'proxy.json']) copyFileSync('projects/demo/' + name, join(folder, name));
mkdirSync(join(folder, 'src/assets'));
for (const name of ['src/index.html', 'src/assets/iranyekan.woff2'])
  copyFileSync('projects/demo/' + name, join(folder, name));
npm('ci');
copyFileSync(join('dist', file), join(folder, file));
npm('install', './' + file);
const installed = join(folder, 'node_modules', '@gtalk', 'chat-angular');
assert.equal(realpathSync(installed), installed);
assert.equal(read(join(installed, 'package.json')).version, lib.version);
run('node_modules/@angular/cli/bin/ng.js', 'build', 'demo', '--stats-json');
const output = join(folder, 'dist', 'demo');
for (const asset of ['emoji-catalog.json', 'emoji-assets.json'])
  assert(existsSync(join(output, 'assets', 'gtalk-chat', asset)));
const stats = read(join(output, 'stats.json'));
const modules = stats.modules || stats.chunks.flatMap((c) => c.modules || []);
const paths = modules
  .map((m) => m.nameForCondition)
  .filter(Boolean)
  .map((p) => resolve(folder, p));
assert(
  paths.some((p) => p.startsWith(installed + sep)),
  'The installed package was not bundled'
);
assert(!paths.some((p) => !p.startsWith(folder + sep)), 'A module was imported from outside the consumer');
console.log('Verified @gtalk/chat-angular', lib.version, 'from', file);
