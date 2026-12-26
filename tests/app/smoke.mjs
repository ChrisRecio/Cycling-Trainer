/**
 * Starts the real app, takes a short ride without a trainer, and checks that it was saved.
 * Usage: node tests/app/smoke.mjs [path to installed app] ; set SHOTS=<folder> to keep screenshots.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

const packaged = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-app-'));
const shots = process.env.SHOTS;
// Drawing in software is slow enough for Chromium to think the graphics have hung and restart them.
const SOFTWARE_DRAWING = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'];
const env = { ...process.env, CYCLING_TRAINER_TEST_DIR: dir };
delete env.NODE_OPTIONS;
const app = await _electron.launch({
  ...(packaged ? { executablePath: packaged } : {}),
  args: [...(packaged ? [] : ['.']), '--no-sandbox', ...SOFTWARE_DRAWING],
  env,
});
const errors = [];
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
/**
 * Machines without a graphics card take many seconds per frame, and the window ignores clicks until
 * the frames already asked for are done. Reading a pixel back waits for exactly that.
 */
const drawn = (page) => page.evaluate(() => {
  const gl = window.__ride.world.renderer.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
});
let failed = false;
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();
  await shot(page, 'home');
  assert.equal(await page.locator('.go .primary').isDisabled(), true, 'needs a trainer');

  await page.getByRole('button', { name: 'Trainer and sensors' }).click();
  await page.getByRole('button', { name: 'Search ANT+' }).click();
  // Machines that run this have no ANT+ stick, so this also proves the USB code loads and reports it.
  await page.getByText('No USB ANT+ stick found.').waitFor({ timeout: 15000 });
  await shot(page, 'devices');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Your bike in the ride').selectOption('beam');
  await shot(page, 'settings');
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByRole('button', { name: /^Ironman Mont-Tremblant/ }).click();
  await page.getByRole('heading', { name: 'Ironman Mont-Tremblant' }).waitFor();
  await page.getByLabel('Pace partners').selectOption('2.5');
  await page.getByLabel('Weather').selectOption('rain');
  // Draw only when asked. Without a graphics card the frame loop would keep the machine busy for minutes.
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });

  // Ride two minutes at once instead of waiting for them.
  const state = await page.evaluate(() => {
    const ride = window.__ride;
    ride.hold();
    ride.step(120, { power: 220, cadence: 88, hr: 145 });
    ride.drawOnce();
    const { session } = ride.o;
    return { distance: session.distance, time: session.time, triangles: ride.world.drawn.triangles };
  });
  await drawn(page);
  assert.ok(state.distance > 700, `rode ${state.distance} m`);
  assert.ok(state.triangles > 500000, `drew ${state.triangles} triangles`);
  await page.getByText('Pace group: 2.5 W/kg, 188 W').waitFor();
  await page.getByText('You are ahead of them').waitFor();
  await shot(page, 'ride');

  if (shots) {
    for (const [name, d, view, course] of JSON.parse(process.env.VIEWS ?? '[]')) {
      void course;
      await page.evaluate(([at, v]) => {
        const r = window.__ride;
        r.o.session.distance = at;
        for (const b of r.o.session.bots.bots) b.d = at + (b.d - at) % 200;
        r.o.session.bots.bots.forEach((b, i) => { b.d = at + 6 + i * 9 - 40; });
        r.step(3, { power: 230, cadence: 88, hr: 150 });
        r.world.camHeading = null;
        r.drawOnce(v);
      }, [d, view]);
      await shot(page, name);
    }
  }
  const segmentId = await page.evaluate(() => window.__ride.o.session.timer.segments[0].id);
  const ridden = await page.evaluate(() => window.__ride.o.session.kilojoules);
  await page.keyboard.press('f');
  await page.keyboard.press('a');
  await page.getByRole('button', { name: 'Sit up (A)' }).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__ride.frame(); }); // one turn of the real frame loop
  await page.getByText('fps, slowest frame').waitFor();
  await drawn(page);
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText('Saved. To add it to Garmin Connect').waitFor();
  const kj = page.locator('.stats .cell', { has: page.getByText('kJ', { exact: true }) }).locator('b');
  const shown = Number((await kj.textContent()).replace(/\D/g, ''));
  assert.ok(Math.abs(shown - ridden) <= 2, `summary says ${shown} kJ after ${ridden}`);
  // Sensors going quiet after a ride must not close the summary.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await shot(page, 'summary');
  const fits = fs.readdirSync(path.join(dir, 'fit'));
  assert.equal(fits.length, 1);
  assert.ok(fs.statSync(path.join(dir, 'fit', fits[0])).size > 2000);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Past rides' }).click();
  await page.getByRole('button', { name: 'Show FIT file' }).waitFor();
  await page.getByRole('button', { name: 'Summary' }).click();
  await page.locator('.traces canvas').first().waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Show FIT file' }).waitFor();
  await shot(page, 'history');

  // Three rides over the first segment, as if they had been done with a trainer.
  const rideDir = path.join(dir, 'data', 'rides');
  const saved = JSON.parse(fs.readFileSync(path.join(rideDir, fs.readdirSync(rideDir)[0]), 'utf8'));
  [101, 95, 99].forEach((seconds, i) => fs.writeFileSync(path.join(rideDir, `ride-${i}.json`), JSON.stringify({
    ...saved, id: `ride-${i}`, demo: false, startedAt: `2026-01-0${i + 1}T12:00:00.000Z`,
    efforts: [{ segmentId, lap: 0, seconds, at: 10 }],
  })));
  await page.reload();
  await page.getByRole('button', { name: /^Ironman Mont-Tremblant/ }).click();
  await page.getByText('best of 3').click();
  const board = page.locator('dialog.board');
  assert.deepEqual(await board.locator('tbody b').allTextContents(), ['1:35', '1:39', '1:41']);
  await shot(page, 'leaderboard');
  await board.getByRole('button', { name: 'Open ride' }).nth(1).click();
  await page.getByRole('button', { name: '2nd of 3' }).click();
  await board.getByText('This ride').waitFor();
  await shot(page, 'leaderboard-summary');
  await board.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; }); // the reload brought it back

  // Set an FTP, build a workout and save it.
  await page.getByRole('navigation').getByRole('button', { name: 'Workouts' }).click();
  await page.getByLabel('Your FTP (watts)').fill('250');
  await page.getByLabel('Your FTP (watts)').press('Tab');
  await page.getByText('Sweet spot 3 × 12').click();
  await page.getByText('90% (225 W)').waitFor();
  await shot(page, 'workouts');
  await page.getByRole('button', { name: 'Build a workout…' }).click();
  await page.getByLabel('Workout name').fill('Tuesday');
  await page.getByLabel('Work power', { exact: true }).fill('120');
  await page.getByLabel('Work power', { exact: true }).press('Tab');
  await page.getByText('= 300 W').waitFor();
  await page.getByLabel('Rest power, unit').selectOption('watts');
  await page.getByRole('button', { name: 'Steady' }).click();
  await shot(page, 'builder');
  await page.getByRole('button', { name: 'Save workout' }).click();
  await page.getByText('120% (300 W), 3 min at 125 W after each').waitFor();
  const [own] = await page.evaluate(() => window.api.workouts());
  assert.deepEqual([own.name, own.steps.map((s) => s.kind).join()], ['Tuesday', 'warmup,intervals,steady,cooldown']);

  // Ride the ramp test to its result, as if on a trainer.
  await page.getByText('Ramp FTP test').first().click();
  await shot(page, 'ramp');
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await page.locator('section.ride .workout-card').waitFor({ timeout: 120000 });
  const loads = await page.evaluate(() => {
    const ride = window.__ride;
    ride.hold();
    ride.o.demo = false;
    ride.o.session.opts.header.demo = false;
    const sent = [];
    ride.o.devices.setLoad = (l) => sent.push(l);
    const { workout } = ride.o.session;
    const second = (power) => { ride.gradeAt = -1e9; ride.step(1, { power, cadence: power ? 90 : 0, hr: 150 }); };
    while (!(workout.inRamp && workout.target === 360)) second(workout.target);
    for (let i = 0; i < 20; i++) second(workout.target);
    ride.drawOnce();
    return sent;
  });
  assert.deepEqual(loads.at(-1), { watts: 360 });
  await drawn(page);
  await page.locator('.workout-card .average .good').waitFor();
  await shot(page, 'ramp-ride');
  await page.evaluate(() => { window.__ride.step(8, { power: 0, cadence: 0, hr: 150 }); });
  await page.getByText('Your FTP is now 260 W. It was 250 W.').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__ride.frame(); });
  await drawn(page);
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText('FTP result: 260 W (250 W before the test).').waitFor();
  await shot(page, 'ramp-summary');
  assert.equal((await page.evaluate(() => window.api.settings())).ftp, 260);
  await page.getByRole('button', { name: 'Go back to 250 W' }).click();
  await page.getByText('Your FTP is back at 250 W.').waitFor();
  assert.equal((await page.evaluate(() => window.api.settings())).ftp, 250);
  assert.deepEqual(errors, []);
  console.log(`App check passed: ${Math.round(state.distance)} m ridden, ${fits[0]} saved.`);
} catch (e) {
  failed = true;
  console.error(e, errors);
} finally {
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
