import { execFileSync } from 'node:child_process';
import { _electron } from 'playwright-core';

// Drawing in software is slow enough for Chromium to think the graphics have hung and restart them.
const SOFTWARE_DRAWING = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'];

/** Starts the built app, or an installed one, with its files kept in `dir`. `software` draws without the graphics card. */
export async function launch(dir, packaged, extra = {}, { software = true } = {}) {
  const env = { ...process.env, CYCLING_TRAINER_TEST_DIR: dir, ...extra };
  delete env.NODE_OPTIONS;
  const app = await _electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [...(packaged ? [] : ['.']), '--no-sandbox', ...(software ? SOFTWARE_DRAWING : [])],
    env,
  });
  app.process().stderr?.on('data', (d) => { if (/Could not recover/.test(d)) process.stderr.write(d); });
  return app;
}

/** Like a power cut: ends the app and its helper processes at once. */
export async function cutOff(app) {
  if (app.process().exitCode !== null) return;
  const gone = new Promise((r) => { app.process().once('exit', r); });
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { stdio: 'ignore' });
  else app.process().kill('SIGKILL');
  await gone;
  await new Promise((r) => { setTimeout(r, 2000); }); // Windows lets go of the dead app's files a moment later
}
