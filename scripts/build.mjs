import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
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
  viteBuild(),
]);
