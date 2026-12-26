import { _electron } from 'playwright-core';

// Drawing in software is slow enough for Chromium to think the graphics have hung and restart them.
const SOFTWARE_DRAWING = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'];

/** Starts the built app, or an installed one, with its files kept in `dir`. */
export function launch(dir, packaged, extra = {}) {
  const env = { ...process.env, CYCLING_TRAINER_TEST_DIR: dir, ...extra };
  delete env.NODE_OPTIONS;
  return _electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [...(packaged ? [] : ['.']), '--no-sandbox', ...SOFTWARE_DRAWING],
    env,
  });
}
