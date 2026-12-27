import { build } from 'esbuild';
import { cpSync, readFileSync } from 'node:fs';
import { build as viteBuild } from 'vite';

// The update check builds the same app under a higher version.
const version = process.env.BUILD_VERSION ?? JSON.parse(readFileSync('package.json', 'utf8')).version;
const common = {
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['electron', 'electron-updater', 'koffi', 'usb'], define: { __APP_VERSION__: JSON.stringify(version) },
};
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' }),
  build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' }),
  build({ bundle: true, platform: 'browser', format: 'esm', target: ['safari16', 'chrome110'], entryPoints: ['src/remote/remote.ts'], outfile: 'dist/remote/remote.js' }),
  viteBuild(),
]);
for (const f of ['index.html', 'remote.css']) cpSync(`src/remote/${f}`, `dist/remote/${f}`);
