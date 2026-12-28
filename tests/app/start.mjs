/**
 * The quick ways from opening the real app to riding: finding a route, riding the last ride again,
 * starting today's workout, and pressing Ride while the trainer is still asleep.
 * Usage: node tests/app/start.mjs [path to installed app] ; set SHOTS=<folder> to keep screenshots.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cutOff, launch } from './launch.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-start-'));
const shots = process.env.SHOTS;
const app = await launch(dir, process.argv[2]);
const errors = [];
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
/** Drawing in software would keep the machine busy for minutes. */
const quiet = (page) => page.evaluate(() => { window.requestAnimationFrame = () => 0; });
const inRide = async (page) => {
  await page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });
  await page.evaluate(() => { window.__ride.hold(); });
};
const ride = (page, seconds) => page.evaluate((n) => { window.__ride.step(n, { power: 220, cadence: 88, hr: 145 }); }, seconds);
/** What the ride on screen was set up as. */
const setup = (page) => page.evaluate(() => {
  const { header, laps, race } = window.__ride.o.session.opts;
  return [header.courseId, laps, header.startDistance, Math.round(header.finishDistance ?? 0), race?.level ?? '', header.demo];
});
const endRide = async (page) => {
  await page.evaluate(() => { window.__ride.drawHud(); });
  await page.getByRole('button', { name: 'Pause (Esc)' }).click({ timeout: 120000 });
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText('Saved.').waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
};
let failed = false;
try {
  const page = await app.firstWindow();
  // The smallest window there is, where things are most likely to cover each other.
  await app.evaluate(({ BrowserWindow }) => { const [w] = BrowserWindow.getAllWindows(); w.unmaximize(); w.setSize(1024, 640); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();
  await page.getByRole('button', { name: 'These are right' }).click();
  await quiet(page);

  // Find a route by words and by time, and open it with Enter.
  const routes = page.locator('.course-list .course:visible');
  const all = await routes.count();
  await page.getByLabel('Time for a lap').selectOption('30');
  const short = await routes.count();
  assert.ok(short > 3 && short < all, `${short} of ${all} routes are short`);
  const words = page.getByRole('searchbox', { name: 'Find a route' });
  await words.fill('no such place');
  await page.getByText('No route fits.').waitFor();
  await page.getByRole('button', { name: 'Show all' }).click();
  assert.equal(await routes.count(), all);
  await words.pressSequentially('quebec tremblant ironman');
  assert.equal(await routes.count(), 1);
  // News from a sensor redraws the page, and the typing goes on.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Ironman Mont-Tremblant' }).waitFor();
  await shot(page, 'start-find');

  // Set up a race over the last 10 km and ride a little of it.
  await page.getByLabel(/^Which part/).selectOption('last-10');
  await page.getByLabel('Race simulated riders').selectOption('harder');
  await page.getByText('More options').click();
  await page.getByLabel('Pace partners').waitFor();
  await shot(page, 'start-more');
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await inRide(page);
  const first = await setup(page);
  assert.deepEqual([first[0], first[1], first[4], first[5]], ['ironman-mont-tremblant', 1, 'harder', true]);
  await ride(page, 60);
  await endRide(page);
  assert.equal(await page.getByText('Last time: ').count(), 0, 'the page still shows that ride');

  // Setting up a trainer starts the search by itself.
  await page.getByRole('button', { name: 'Set up your trainer…' }).click();
  await page.getByText('No USB ANT+ stick found.').waitFor({ timeout: 15000 });
  const ant = (e) => app.evaluate(({ BrowserWindow }, m) => BrowserWindow.getAllWindows()[0].webContents.send('ant', m), e);
  await ant({ type: 'found', device: { kind: 'trainer', via: 'ant', id: '41234', name: 'Trainer 41234' } });
  await page.getByRole('button', { name: 'Use this one' }).click();
  await page.getByText('Trainer 41234 over ANT+').waitFor();

  // After a restart the last ride is one press away, even with the trainer asleep.
  // A real ride a few days ago makes the app suggest something for today.
  const rideDir = path.join(dir, 'data', 'rides');
  const saved = JSON.parse(fs.readFileSync(path.join(rideDir, fs.readdirSync(rideDir)[0]), 'utf8'));
  fs.writeFileSync(path.join(rideDir, 'ride-old.json'), JSON.stringify({ ...saved, id: 'ride-old', demo: false, courseId: 'mirror-lake', race: undefined, startedAt: new Date(Date.now() - 4 * 86400_000).toISOString() }));
  await page.evaluate(async () => { await window.api.saveSettings({ ...await window.api.settings(), courseId: 'mount-diablo' }); });
  await page.reload();
  await page.getByRole('heading', { name: 'Mount Diablo' }).waitFor();
  await quiet(page);
  assert.deepEqual(await page.locator('.course-list .course strong').evaluateAll((list) => list.slice(0, 2).map((x) => x.textContent)), ['Ironman Mont-Tremblant', 'Mirror Lake Loop']);
  await page.getByText(/^Last time: Ironman Mont-Tremblant, 79\.0 to 89\.0 km, a race\.$/).waitFor();
  await shot(page, 'start-home');
  await page.getByRole('button', { name: 'Ride it again' }).click();
  await inRide(page);
  assert.deepEqual(await setup(page), [...first.slice(0, 5), false]);
  // The ride waits for the trainer, and its clock does not run.
  const waiting = await page.evaluate(() => {
    const r = window.__ride;
    r.step(5, r.o.devices.read());
    r.drawHud();
    return [r.o.session.time, r.o.session.race.riders?.[0]?.d ?? null, r.banner.hidden];
  });
  assert.equal(waiting[0], 0);
  assert.equal(waiting[2], false, 'says what it waits for');
  await shot(page, 'start-waiting');
  await ride(page, 40);
  assert.ok(await page.evaluate(() => window.__ride.o.session.distance - window.__ride.o.session.start > 100), 'rides once the trainer wakes');
  await endRide(page);

  // Today's workout starts from the same page.
  await page.getByRole('button', { name: /^Mount Diablo/ }).click();
  await page.locator('.today', { hasText: 'Today: ' }).getByRole('button', { name: 'Start workout' }).click();
  await inRide(page);
  assert.ok(await page.evaluate(() => !!window.__ride.o.session.workout), 'the workout is on');
  await ride(page, 40);
  await page.evaluate(() => { window.__ride.drawHud(); });
  await shot(page, 'start-workout');
  await endRide(page);
  assert.deepEqual(errors, []);
  console.log('Quick start check passed.');
} catch (e) {
  failed = true;
  if (shots) await app.windows()[0]?.screenshot({ path: path.join(shots, 'start-failed.png') }).catch(() => {});
  console.error(e, errors);
} finally {
  if (failed) await cutOff(app);
  else await app.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
