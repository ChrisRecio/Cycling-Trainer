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
  await shot(page, 'settings');
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByRole('button', { name: /Mont-Tremblant/ }).click();
  await page.getByRole('heading', { name: 'Ironman Mont-Tremblant' }).waitFor();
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
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__ride.frame(); }); // one turn of the real frame loop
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
  await page.getByRole('button', { name: /Mont-Tremblant/ }).click();
  await page.getByText('best of 3').click();
  const board = page.locator('dialog.board');
  assert.deepEqual(await board.locator('tbody b').allTextContents(), ['1:35', '1:39', '1:41']);
  await shot(page, 'leaderboard');
  await board.getByRole('button', { name: 'Open ride' }).nth(1).click();
  await page.getByRole('button', { name: '2nd of 3' }).click();
  await board.getByText('This ride').waitFor();
  await shot(page, 'leaderboard-summary');
  await board.getByRole('button', { name: 'Close' }).click();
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
