import { _electron } from 'playwright-core';

// Drawing in software is slow enough for Chromium to think the graphics have hung and restart them.
const SOFTWARE_DRAWING = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'];

/** Starts the built app, or an installed one, with its files kept in `dir`. */
export async function launch(dir, packaged, extra = {}) {
  const env = { ...process.env, CYCLING_TRAINER_TEST_DIR: dir, ...extra };
  delete env.NODE_OPTIONS;
  const app = await _electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [...(packaged ? [] : ['.']), '--no-sandbox', ...SOFTWARE_DRAWING],
    env,
  });
  app.process().stderr?.on('data', (d) => { if (/Could not recover/.test(d)) process.stderr.write(d); });
  return app;
}
