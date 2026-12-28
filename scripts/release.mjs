/**
 * Builds the Windows installer on Linux and publishes it as a GitHub release, without GitHub's build machines.
 *   npm run release              builds what is checked out, into /tmp/cycling-trainer-release/release
 *   npm run release -- --publish then publishes it. Only for main as it is on GitHub, once `npm run check` has passed.
 * Needs wine, which only writes the icon and version into the program (Debian and Ubuntu):
 *   dpkg --add-architecture i386 && apt-get update && apt-get install --no-install-recommends wine wine64 wine32:i386
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const publish = process.argv.includes('--publish');
const { version, build: { publish: { owner, repo } } } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const tag = `v${version}`;
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options });
const read = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const api = (...args) => JSON.parse(read('gh', ['api', ...args]) || 'null');

const commit = read('git', ['rev-parse', 'HEAD']);
if (publish) {
  if (read('git', ['status', '--porcelain'])) throw new Error('There are changes that are not committed.');
  if (api(`repos/${owner}/${repo}/commits/main`).sha !== commit) throw new Error('Check out main as it is on GitHub first.');
  if (api(`repos/${owner}/${repo}/releases?per_page=100`).some((r) => r.tag_name === tag)) throw new Error(`${tag} already has a release or a draft of one.`);
}

// The program's own folder holds this machine's native modules, so Windows's are fetched into a copy.
const work = path.join(os.tmpdir(), 'cycling-trainer-release');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
run(process.execPath, ['scripts/build.mjs']);
for (const f of ['package.json', 'package-lock.json', 'LICENSE', 'assets', 'courses', 'dist']) fs.cpSync(f, path.join(work, f), { recursive: true });
run('npm', ['ci', '--omit=dev', '--os=win32', '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: work });

// Wine crashes on some of the variables a cloud machine sets, so it gets only the ones it needs.
const bin = path.join(work, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'wine'), `#!/bin/sh
exec env -i HOME="$HOME" PATH=/usr/bin:/bin DISPLAY="$DISPLAY" WINEARCH=win32 WINEPREFIX="$HOME/.cache/cycling-trainer-wine" WINEDEBUG=-all /usr/bin/wine "$@"
`, { mode: 0o755 });
const electron = JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8')).version;
run(process.execPath, ['node_modules/electron-builder/cli.js', '--projectDir', work, '--win', '--x64', '--publish', 'never', `-c.electronVersion=${electron}`],
  { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });

const installer = path.join(work, 'release', `Cycling-Trainer-Setup-${version}.exe`);
const latest = path.join(work, 'release', 'latest.yml');
// The app refuses an update whose hash differs from latest.yml.
const hash = createHash('sha512').update(fs.readFileSync(installer)).digest('base64');
if (!fs.readFileSync(latest, 'utf8').includes(hash)) throw new Error('latest.yml does not describe this installer.');
console.log(`Built ${installer}`);

if (publish) {
  // A draft until both files are there, so that no app finds half a release.
  const { id } = api(`repos/${owner}/${repo}/releases`, '-f', `tag_name=${tag}`, '-f', `target_commitish=${commit}`,
    '-f', `name=Cycling Trainer ${tag}`, '-F', 'draft=true', '-F', 'generate_release_notes=true');
  for (const [file, type] of [[installer, 'application/octet-stream'], [latest, 'text/yaml']]) {
    const asset = api('-X', 'POST', `https://uploads.github.com/repos/${owner}/${repo}/releases/${id}/assets?name=${path.basename(file)}`,
      '-H', `Content-Type: ${type}`, '--input', file);
    if (asset.state !== 'uploaded' || asset.size !== fs.statSync(file).size) throw new Error(`${path.basename(file)} did not arrive whole. The draft release stays unpublished.`);
  }
  const done = api('-X', 'PATCH', `repos/${owner}/${repo}/releases/${id}`, '-F', 'draft=false', '-f', 'make_latest=true');
  console.log(`Published ${done.html_url}`);
}
