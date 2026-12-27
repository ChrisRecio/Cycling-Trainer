/**
 * Every check a change has to pass before it is merged, on this machine.
 *   npm run check            all of it: on Linux with a pretend screen, on Windows with the packaged app
 *   npm run check -- ride    only the named app checks (start, ride, recovery, garmin), after building
 * Nothing is installed, and the app checks keep their files in a temporary folder.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const windows = process.platform === 'win32';
const only = process.argv.slice(2);
const APP = path.resolve('release/win-unpacked/Cycling Trainer.exe');
const CHECKS = { start: 'start', ride: 'smoke', recovery: 'recovery', garmin: 'garmin' };
const unknown = only.filter((c) => !CHECKS[c]);
if (unknown.length) throw new Error(`No such check: ${unknown.join(', ')}. Choose from ${Object.keys(CHECKS).join(', ')}.`);

function run(title, command, args, limit) {
  const from = Date.now();
  console.log(`\n== ${title}`);
  const { status, error } = spawnSync(command, args, { stdio: 'inherit', timeout: limit * 60_000 });
  if (status !== 0) {
    console.error(`\n${title} failed${error ? `: ${error.message}` : ''}.`);
    process.exit(1);
  }
  console.log(`== ${title} passed in ${Math.round((Date.now() - from) / 1000)} s`);
}
const node = (title, file, args = [], limit = 5) => run(title, process.execPath, [file, ...args], limit);

if (!only.length) {
  node('Types', 'node_modules/typescript/bin/tsc', ['-p', '.']);
  node('Lint', 'node_modules/oxlint/bin/oxlint', ['src', 'tests', 'scripts']);
  node('Unit tests', 'node_modules/vitest/vitest.mjs', ['run', '--coverage']);
}
node('Build', 'scripts/build.mjs');
if (windows) {
  fs.rmSync('release', { recursive: true, force: true });
  node('Installer', 'node_modules/electron-builder/cli.js', ['--win', '--x64', '--publish', 'never'], 20);
}
for (const [name, file] of Object.entries(CHECKS)) {
  if (only.length && !only.includes(name)) continue;
  const test = `tests/app/${file}.mjs`;
  if (windows) node(`App: ${name}`, test, [APP], 30);
  // The screen restarts when its last window closes, unless told not to. A check that opens the app again would then find none.
  else run(`App: ${name}`, 'xvfb-run', ['-a', '-s', '-screen 0 1600x900x24 -noreset', process.execPath, test], 30);
}
console.log(`\nAll checks passed${windows ? ' on Windows' : ''}: ${JSON.parse(fs.readFileSync('package.json', 'utf8')).version}`);
