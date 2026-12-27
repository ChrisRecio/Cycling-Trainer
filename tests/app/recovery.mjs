/**
 * Rides in the real app and cuts the ride off in every way a PC can: the app is killed, its screen
 * crashes, its window is closed. The ride must survive each one.
 * Usage: node tests/app/recovery.mjs [path to installed app]
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './launch.mjs';

const packaged = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-recovery-'));
const shots = process.env.SHOTS;
const saved = () => fs.readdirSync(path.join(dir, 'data', 'rides')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, 'data', 'rides', f), 'utf8')));
const quiet = (page) => page.evaluate(() => { window.requestAnimationFrame = () => 0; });
const inRide = (page) => page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });
/** Ride, then wait until the last full batch of seconds is on disk. */
const rideFor = (page, seconds) => page.evaluate(async (n) => {
  const ride = window.__ride;
  ride.hold();
  ride.step(n, { power: 220, cadence: 88, hr: 145 });
  // A write that was already on its way holds these seconds back until the ride's next moment.
  while (ride.logging || ride.o.session.samples.t.length - ride.logged >= 5) {
    if (!ride.logging) ride.step(0.1, { power: 220, cadence: 88, hr: 145 });
    await new Promise((r) => setTimeout(r, 20));
  }
  return ride.o.session.distance;
}, seconds);

const step = (name) => console.log(`${new Date().toISOString().slice(11, 19)} ${name}`);
let app;
let failed = false;
try {
  app = await launch(dir, packaged);
  step('started');
  let page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();
  await quiet(page);
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await inRide(page);
  const first = await rideFor(page, 120);
  // Like a power cut, this takes the app's helper processes with it.
  const gone = new Promise((r) => { app.process().once('exit', r); });
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { stdio: 'ignore' });
  else app.process().kill('SIGKILL');
  await gone;
  await new Promise((r) => { setTimeout(r, 2000); }); // Windows lets go of the dead app's files a moment later

  app = await launch(dir, packaged);
  page = await app.firstWindow();
  await page.getByText('Your last ride was cut off').waitFor({ timeout: 60000 });
  if (shots) await page.screenshot({ path: path.join(shots, 'cut-off.png') });
  step('back after being killed');
  // A screen that stops before the rider answers must ask again.
  await page.reload();
  await page.getByText('Your last ride was cut off').waitFor({ timeout: 60000 });
  assert.equal(saved().length, 1, 'saved before anything is asked');
  assert.ok(Math.abs(saved()[0].distance - first) < 80, `kept ${saved()[0].distance} of ${first} m`);
  await quiet(page);
  await page.getByRole('button', { name: 'Carry on riding' }).click();
  await inRide(page);
  const second = await rideFor(page, 60);
  assert.ok(second > first + 200, `carried on from ${first} to ${second} m`);

  // The screen crashes; the rest of the app brings it back.
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(); });
  let onScreen = '';
  for (let i = 0; i < 100 && !onScreen.includes('cut off'); i++) {
    await new Promise((r) => { setTimeout(r, 200); });
    onScreen = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents
      .executeJavaScript('document.body.innerText').catch(() => '')).catch(() => '');
  }
  assert.match(onScreen, /Your last ride was cut off/);
  step('back after its screen crashed');
  assert.equal(saved().length, 1, 'still one ride');
  assert.ok(Math.abs(saved()[0].distance - second) < 80);
  await app.close();

  // A workout that is cut off carries on at the same step and intensity.
  app = await launch(dir, packaged);
  page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();
  await quiet(page);
  await page.getByRole('navigation').getByRole('button', { name: 'Workouts' }).click();
  await page.locator('.course-list summary', { hasText: 'Sweet spot' }).click();
  await page.getByText('Sweet spot 3 × 12').click();
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await inRide(page);
  await rideFor(page, 60);
  for (const key of ['n', 'ArrowDown', 'm', 't']) await page.keyboard.press(key);
  await rideFor(page, 30);
  const at = () => page.evaluate(() => {
    const { workout: w } = window.__ride.o.session;
    window.__ride.drawOnce();
    return [w.block.label, w.scale, w.hold, Math.round(w.remaining / 10)];
  });
  const left = await at();
  assert.deepEqual(left, ['Interval 1 of 3', 0.95, false, 75]);
  if (shots) await page.screenshot({ path: path.join(shots, 'workout-controls.png') });
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(); });
  const text = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents
    .executeJavaScript('document.body.innerText').catch(() => '')).catch(() => '');
  for (let i = 0; i < 100 && !/Sweet spot.*has been saved/.test(await text()); i++) await new Promise((r) => { setTimeout(r, 200); });
  // Playwright loses a crashed page, so go on through the app itself.
  const run = (code) => app.evaluate(({ BrowserWindow }, js) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(js, true), code);
  await run(`window.requestAnimationFrame = () => 0; [...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Carry on riding').click()`);
  let back = null;
  for (let i = 0; i < 300 && !back; i++) {
    await new Promise((r) => { setTimeout(r, 200); });
    back = await run(`(() => { const w = window.__ride?.o.session.workout; return w ? [w.block.label, w.scale, w.hold, Math.round(w.remaining / 10)] : null; })()`);
  }
  assert.deepEqual(back, left);
  await run('window.__ride.hold(); window.__ride.end();');
  for (let i = 0; i < 100 && !/Done/.test(await text()); i++) await new Promise((r) => { setTimeout(r, 200); });
  await app.close();
  step('back in its workout');

  // Closing the window asks first, and saves.
  app = await launch(dir, packaged);
  page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();
  assert.equal(await page.getByText('Your last ride was cut off').count(), 0, 'offered only once');
  await quiet(page);
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await inRide(page);
  await rideFor(page, 62);
  const close = (answer) => app.evaluate(({ BrowserWindow, dialog }, response) => {
    dialog.showMessageBox = async () => ({ response, checkboxChecked: false });
    BrowserWindow.getAllWindows()[0].close();
  }, answer);
  await close(1);
  assert.ok((await rideFor(page, 10)) > 0, 'keeps riding');
  const ridden = await page.evaluate(() => window.__ride.o.session.time);
  const closed = new Promise((r) => { app.process().once('exit', r); });
  await close(0);
  await closed;
  app = null;
  assert.equal(saved().length, 3);
  // A machine that draws too slowly to answer in time falls back to the log, up to 5 seconds behind.
  assert.ok(saved().some((r) => Math.abs(r.seconds - ridden) < 7), `saved ${saved().map((r) => r.seconds)} s of ${ridden}`);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'data')).filter((f) => f.endsWith('.jsonl')), []);
  console.log('Recovery check passed.');
} catch (e) {
  failed = true;
  console.error(e);
  console.error('files:', fs.readdirSync(path.join(dir, 'data')).filter((f) => f.startsWith('ride-')), saved().map((r) => [r.id, r.distance]));
  const seen = app && await Promise.race([
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript('document.body.innerText')).catch(String),
    new Promise((r) => { setTimeout(r, 5000, 'the screen does not answer'); }),
  ]);
  console.error('on screen:', seen);
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(failed ? 1 : 0);
