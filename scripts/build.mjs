import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { build as viteBuild } from 'vite';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const common = {
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['electron', 'koffi', 'usb'], define: { __APP_VERSION__: JSON.stringify(version) },
};
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' }),
  build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' }),
  viteBuild(),
]);
