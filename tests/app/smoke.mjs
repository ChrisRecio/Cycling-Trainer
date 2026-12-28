/**
 * Starts the real app, takes a short ride without a trainer, and checks that it was saved.
 * Usage: node tests/app/smoke.mjs [path to installed app] ; set SHOTS=<folder> to keep screenshots.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { cutOff, launch } from './launch.mjs';
import { mapStandIn } from './mapStandIn.mjs';

const packaged = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-app-'));
const shots = process.env.SHOTS;
const world = await mapStandIn();
const app = await launch(dir, packaged, { CYCLING_TRAINER_TEST_MAP: world.url });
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
  assert.equal(await page.locator('h1 .version').textContent(), await page.evaluate(() => window.api.version));
  await page.getByRole('button', { name: 'These are right' }).click();
  await page.getByText('Before you ride').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.go .primary').isDisabled(), true, 'needs a trainer');

  await page.getByRole('button', { name: 'Trainer and sensors' }).click();
  await page.getByRole('button', { name: 'Search ANT+' }).click();
  // Under test the app passes over any real stick, so this also proves the USB code loads and reports it.
  await page.getByText('No USB ANT+ stick found.').waitFor({ timeout: 15000 });
  await shot(page, 'devices');
  // Stand in for a trainer: choose it, calibrate it, and forget it again.
  const ant = (e) => app.evaluate(({ BrowserWindow }, m) => BrowserWindow.getAllWindows()[0].webContents.send('ant', m), e);
  await ant({ type: 'found', device: { kind: 'trainer', via: 'ant', id: '41234', name: 'Trainer 41234' } });
  await ant({ type: 'found', device: { kind: 'power', via: 'ant', id: '5', name: 'Power meter 5' } });
  await page.getByText('Power meter 5 (ANT+)').waitFor();
  await page.getByRole('listitem').filter({ hasText: 'Trainer 41234' }).getByRole('button', { name: 'Use this one' }).click();
  await page.getByText('Trainer 41234 over ANT+').waitFor();
  await ant({ type: 'signal', kind: 'trainer', live: true });
  await ant({ type: 'data', kind: 'trainer', data: { power: 150, uncalibrated: true } });
  await page.getByText('Your trainer asks to be calibrated.').waitFor();
  await page.getByRole('button', { name: 'Calibrate…' }).click();
  await ant({ type: 'data', kind: 'trainer', data: { speed: 8 } });
  await ant({ type: 'calibration', page: [2, 0x80, 0x40, 0xff, 0x8c, 0x28, 0xff, 0xff] });
  await page.getByText('Speed up to 37.4 km/h.').waitFor();
  await shot(page, 'calibrate');
  await ant({ type: 'calibration', page: [2, 0x80, 0x80, 0xff, 0x8c, 0x28, 0xff, 0xff] });
  await page.getByText('Stop pedalling now').waitFor();
  await ant({ type: 'calibration', page: [1, 0x80, 0, 0x5a, 0xff, 0xff, 0x10, 0x20] });
  await page.getByText('Done. The trainer keeps the result.').waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByText('Do this now and then').waitFor();
  await shot(page, 'devices-trainer');
  await page.getByRole('button', { name: 'Forget' }).click();
  await page.getByText('Trainer 41234 over ANT+').waitFor({ state: 'detached' });

  // Draw a route on the map, and find it among the routes.
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByRole('button', { name: 'Draw a route…' }).click();
  await page.getByLabel('Find a place').fill('Lake Placid');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.waitForTimeout(500);
  const map = page.locator('.draw-map');
  await map.click({ position: { x: 150, y: 400 } });
  await page.getByText('Click where the route goes next.').waitFor();
  await map.click({ position: { x: 600, y: 150 } });
  await page.getByText(/^\d\.\d+ km, \d+ m of climbing$/).waitFor();
  await page.getByRole('button', { name: 'Same way back' }).click();
  await page.getByText(/a loop you can ride for several laps, \d+ m of climbing/).waitFor();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Close the loop' }).click();
  await page.getByText(/a loop you can ride for several laps, \d+ m of climbing/).waitFor();
  await page.getByLabel('Name').fill('My Sunday loop');
  await shot(page, 'draw');
  await page.getByRole('button', { name: 'Save route' }).click();
  await page.getByRole('heading', { name: 'My Sunday loop' }).waitFor();
  await shot(page, 'drawn-route');
  assert.ok(world.asked.length > 10 && world.asked.every((a) => /^CyclingTrainer\/[\d.]+$/.test(a.agent)), 'says who is asking');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('button', { name: 'Remove route' }).click();
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: 'Kilojoules' }).uncheck();
  await page.getByRole('checkbox', { name: 'Height climbed' }).uncheck();
  await shot(page, 'settings-numbers');
  await page.getByLabel('Your bike in the ride').selectOption('beam');
  await page.getByLabel(/^JerseyChest/).selectOption('hoops');
  await page.getByLabel(/^HelmetVented/).selectOption('timetrial');
  await page.getByLabel('Jersey colour', { exact: true }).fill('#c21f30');
  await page.locator('.rider-preview canvas').waitFor();
  if (shots) await page.waitForTimeout(3000);
  const { look } = await page.evaluate(() => window.api.settings());
  assert.deepEqual([look.jersey, look.helmet, look.jerseyColor], ['hoops', 'timetrial', '#c21f30']);
  await shot(page, 'settings');
  // On Windows a real voice has to say something, unheard. GitHub's machines have no sound output, and there Windows refuses to speak. After that a stand-in takes over, so checks are quiet and the same everywhere.
  if (process.platform === 'win32') {
    const spoke = await page.evaluate(() => new Promise((resolve) => {
      const voice = speechSynthesis.getVoices().find((v) => v.localService && /^en/i.test(v.lang));
      if (!voice) { resolve('no English voice on this PC'); return; }
      const u = new SpeechSynthesisUtterance('Climb ahead.');
      Object.assign(u, { voice, volume: 0, onend: () => resolve('spoke'), onerror: (e) => resolve(e.error) });
      window.__utterance = u;
      setTimeout(() => resolve('never finished'), 15000);
      speechSynthesis.speak(u);
    }));
    const outputs = await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput').length);
    console.log(`Real voice: ${spoke}, with ${outputs} sound outputs`);
    assert.equal(spoke, outputs ? 'spoke' : 'synthesis-failed');
  }
  const standIn = () => {
    window.__spoken = [];
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    const voices = [{ name: 'Online voice', lang: 'en-US', localService: false }, { name: 'Anna', lang: 'de-DE', localService: true, default: true }, { name: 'Test voice', lang: 'en-US', localService: true }];
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: Object.assign(new EventTarget(), {
      getVoices: () => voices, cancel: () => {},
      speak: (u) => { window.__spoken.push([u.text, u.voice.name, u.volume]); u.onend(); }, // at once, because checks ride minutes in one go
    }) });
  };
  await page.addInitScript(standIn);
  await page.evaluate(standIn);
  await page.getByRole('navigation').getByRole('button', { name: 'Settings' }).click();
  assert.deepEqual(await page.getByLabel(/^Speaker/).locator('option').allTextContents(), ['Anna', 'Test voice']);
  await page.getByLabel(/^Voice loudness/).fill('50');
  await page.getByLabel('Climbs and sprints').uncheck();
  await page.getByRole('button', { name: 'Hear the voice' }).click();
  assert.deepEqual(await page.evaluate(() => window.__spoken.at(-1)), ['Climb in 300 metres. 2.4 kilometres at 6 percent.', 'Test voice', 0.5]);
  assert.deepEqual((await page.evaluate(() => window.api.settings())).voice, { loudness: 0.5, name: '', off: ['climbs'] });
  await page.getByRole('heading', { name: 'Voice' }).scrollIntoViewIfNeeded();
  await shot(page, 'voice');
  await page.getByLabel('Let a paired phone steer the ride').check();
  await page.getByRole('button', { name: 'Pair a phone' }).click();
  await page.locator('.square-code').waitFor();
  const scanned = `${(await page.evaluate(() => window.api.remoteStatus())).urls[0]}/#${await page.locator('.pairing .code').textContent()}`;
  await page.locator('.square-code').scrollIntoViewIfNeeded();
  await shot(page, 'pairing');
  // News from the updater must not wipe a half-typed number, and shows up once it is entered.
  const weight = page.getByLabel('Your weight, dressed to ride');
  await weight.fill('82');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('update', { state: 'latest' }));
  await page.waitForTimeout(300);
  assert.equal(await weight.inputValue(), '82');
  await weight.press('Enter');
  await page.getByText('This is the newest version.').waitFor();
  assert.equal((await page.evaluate(() => window.api.settings())).riderKg, 82);
  await weight.fill('75');
  await weight.press('Tab');
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByRole('button', { name: /^Ironman Mont-Tremblant/ }).click();
  await page.getByRole('heading', { name: 'Ironman Mont-Tremblant' }).waitFor();
  // Choose a part of the course: from the list, by dragging, and all of it again.
  await page.getByLabel(/^Which partThe whole course/).selectOption('last-30');
  await page.getByText(/^Part of the course, 59\.0 to 89\.0 km: 30\.0 km, /).waitFor();
  await shot(page, 'part-of-course');
  const picture = page.locator('.course-profile');
  await picture.scrollIntoViewIfNeeded();
  const box = await picture.boundingBox();
  await page.mouse.move(box.x + box.width * 0.75, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 50, { steps: 4 });
  await page.mouse.up();
  await page.getByText(/^Part of the course, 44\.\d to 66\.\d km: 22\.\d km, /).waitFor();
  await page.getByLabel(/^Which partThe whole course/).selectOption('');
  await page.getByText(/^89\.0 km, /).waitFor();
  await page.getByText('More options').click();
  await page.getByLabel('Pace partners').selectOption('2.5');
  await page.getByLabel('Weather').selectOption('rain');
  // Draw only when asked. Without a graphics card the frame loop would keep the machine busy for minutes.
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await page.getByRole('button', { name: 'Try without a trainer' }).click({ timeout: 120000 }); // building the course holds the page up
  await page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });

  assert.deepEqual(await page.evaluate(() => window.__ride.world.lateShaders), [], 'the first frame waits for no shader');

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
  // The shadows of trees and houses are kept while nothing changes, and drawn anew once you have moved on.
  const shades = await page.evaluate(() => {
    const ride = window.__ride;
    const { world: drawn3d, o } = ride;
    drawn3d.preload(o.session);
    ride.drawOnce();
    const count = [drawn3d.sun.shade.drawn];
    for (const seconds of [0.05, 2]) {
      ride.step(seconds, { power: 220, cadence: 88, hr: 145 });
      ride.drawOnce();
      count.push(drawn3d.sun.shade.drawn);
    }
    return { count, error: drawn3d.renderer.getContext().getError() };
  });
  assert.equal(shades.count[1], shades.count[0], 'the kept shadows were drawn again');
  assert.equal(shades.count[2], shades.count[0] + 1, 'the kept shadows were not drawn anew');
  assert.equal(shades.error, 0);
  await page.getByText('Pace group: 2.5 W/kg, 188 W').waitFor();
  await page.getByText('You are ahead of them').waitFor();
  await shot(page, 'ride');
  if (await page.locator('.hud-left .cell').count() !== 6 || await page.locator('.hud-top .cell').count() !== 6) throw new Error('hidden numbers still show');
  if (!await page.locator('.effort.heart').isVisible()) throw new Error('no heart rate graph');

  // A photo of the ride is a real picture, not an empty one.
  await page.keyboard.press('p');
  await page.getByText('Photo saved').waitFor({ timeout: 60000 });
  const photos = fs.readdirSync(path.join(dir, 'photos'));
  assert.equal(photos.length, 1);
  assert.match(photos[0], /^\d{4}-\d\d-\d\d \d{6} Ironman Mont-Tremblant\.jpg$/);
  assert.ok(fs.statSync(path.join(dir, 'photos', photos[0])).size > 60000, 'the photo shows something');
  if (shots) fs.copyFileSync(path.join(dir, 'photos', photos[0]), path.join(shots, 'photo.jpg'));

  // Hold a power instead of the hills, change it, and go back.
  const held = await page.evaluate(() => {
    const ride = window.__ride;
    const { devices } = ride.o;
    const sent = [];
    devices.setLoad = (l) => sent.push(l);
    for (const key of ['l', 'ArrowUp', 'l']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key }));
      ride.gradeAt = -1e9;
      ride.step(1, { power: 220, cadence: 88, hr: 145 });
    }
    delete devices.setLoad;
    return sent;
  });
  assert.deepEqual(held.slice(0, 2), [{ watts: 220 }, { watts: 225 }]);
  assert.equal(typeof held[2].grade, 'number');
  await page.keyboard.press('l');
  await page.evaluate(() => { window.__ride.drawOnce(); });
  await drawn(page);
  await page.getByText('Holding your power').waitFor();
  await shot(page, 'hold');
  // A phone that scanned the code pauses the ride and goes on.
  // It was paired once before and then removed, so its old key means nothing any more.
  const [phone] = await Promise.all([app.waitForEvent('window'), app.evaluate(async ({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, useContentSize: true });
    await w.loadURL(url.replace(/#.*/, 'remote.css'));
    await w.webContents.executeJavaScript("localStorage.setItem('cycling-trainer-key', 'removed')");
    void w.loadURL(url);
  }, scanned)]);
  await phone.getByRole('button', { name: 'Back to the hills' }).waitFor();
  await shot(phone, 'phone');
  await phone.getByRole('button', { name: 'Pause' }).click();
  await phone.getByRole('button', { name: 'Keep riding' }).first().click();
  await phone.getByRole('button', { name: 'Harder' }).click();
  await phone.getByText('225 W').waitFor();
  await phone.getByRole('button', { name: 'End ride' }).click();
  await phone.getByText('End the ride and save it?').waitFor();
  await phone.locator('#no').click();
  await phone.close();
  // Turn around, look back up the road, and turn again.
  const turn = (frames) => page.evaluate((count) => {
    const ride = window.__ride;
    const { session } = ride.o;
    const from = session.distance;
    ride.press({ key: 'u', repeat: false, ctrlKey: false });
    ride.step(8, { power: 200, cadence: 88, hr: 145 });
    for (let i = 0; i < count; i++) ride.drawOnce('chase');
    return [session.dir, session.distance - from];
  }, frames);
  const [away, went] = await turn(shots ? 6 : 1); // the camera swings round over a few frames
  assert.ok(away === -1 && went < -10, `turned around and went ${went} m`);
  await drawn(page);
  await shot(page, 'turned');
  const [again, forth] = await turn(0);
  assert.ok(again === 1 && forth > 10, `turned again and went ${forth} m`);

  if (shots) {
    for (const [name, d, view, course] of JSON.parse(process.env.VIEWS ?? '[]')) {
      void course;
      await page.evaluate(([at, v]) => {
        const r = window.__ride;
        r.o.session.distance = at;
        for (const b of r.o.session.bots.bots) b.d = at + (b.d - at) % 200;
        r.o.session.bots.bots.forEach((b, i) => { b.d = at + 6 + i * 9 - 40; });
        r.step(3, { power: 230, cadence: 88, hr: 150 });
        r.world.cut();
        r.drawOnce(v);
      }, [d, view]);
      await shot(page, name);
    }
  }
  const lapLength = await page.evaluate(() => window.__ride.o.session.opts.course.lapLength);
  const segmentId = await page.evaluate(() => window.__ride.o.session.timer.segments[0].id);
  const ridden = await page.evaluate(() => window.__ride.o.session.kilojoules);
  await page.keyboard.press('f');
  await page.keyboard.press('a');
  await page.getByRole('button', { name: 'Sit up (A)' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.pause').getByLabel(/^Sound/).fill('40');
  await page.evaluate(() => { window.__ride.frame(); }); // one turn of the real frame loop
  await page.getByText('fps, slowest frame').waitFor();
  await drawn(page);
  await shot(page, 'pause');
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText('Saved.').waitFor();
  assert.equal(await page.getByText('Garmin Connect').count(), 0, 'nobody rode a try-out');
  assert.equal((await page.evaluate(() => window.api.settings())).loudness, 0.4);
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
    finished: true, turned: false, distance: 2 * lapLength, seconds: seconds * 60,
  })));
  // And one a few days ago with 20 minutes at 290 W.
  const samples = Object.fromEntries(Object.entries(saved.samples).map(([k, v]) => [k, Array.from({ length: 1300 }, (_, i) => (k === 't' ? i + 1 : k === 'power' ? 290 : v[0]))]));
  fs.writeFileSync(path.join(rideDir, 'ride-strong.json'), JSON.stringify({
    ...saved, id: 'ride-strong', demo: false, startedAt: new Date(Date.now() - 3 * 86400_000).toISOString(), seconds: 1300, avgPower: 290, samples, efforts: [],
  }));
  // And steady hours on which heart rate drifted up, less each time.
  [[60, 9], [35, 7], [10, 4]].forEach(([days, percent], i) => {
    const steady = Object.fromEntries(Object.entries(saved.samples).map(([k, v]) => [k, Array.from({ length: 4200 }, (_, s) => (
      k === 't' || k === 'wall' ? s + 1 : k === 'power' ? 150 : k === 'hr' ? Math.round(135 * (s < 2400 ? 1 : 1 + percent / 100) + Math.sin(s / 7) * 1.4) : v[0]))]));
    fs.writeFileSync(path.join(rideDir, `ride-steady-${i}.json`), JSON.stringify({
      ...saved, id: `ride-steady-${i}`, demo: false, startedAt: new Date(Date.now() - days * 86400_000).toISOString(), seconds: 4200, avgPower: 150, samples: steady, efforts: [], finish: undefined, finished: false,
    }));
  });
  await page.reload();
  await page.getByRole('heading', { name: 'Ironman Mont-Tremblant' }).waitFor(); // the route ridden last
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
  await page.getByText('4:00 off your best at the time.').waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /^Your best for the whole route: 1:35:00 of 3 rides/ }).click();
  assert.deepEqual(await board.locator('tbody b').allTextContents(), ['1:35:00', '1:39:00', '1:41:00']);
  await board.getByRole('button', { name: 'Close' }).click();
  await shot(page, 'home-today');
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; }); // the reload brought it back

  // Rehearse a race: race-day weather moves its time, reminders come up, and the summary reviews the watts.
  await page.getByRole('button', { name: /^Lookout Mountain/ }).click();
  await page.getByText('More options').click(); // the reload folded them
  await page.getByLabel('Pacing plan').selectOption('rehearse');
  await page.getByText(/^Predicted time: /).waitFor();
  await page.getByLabel(/^Race-day wind/).fill('20');
  await page.getByLabel(/^Race-day wind/).press('Tab');
  await page.getByLabel('Wind from').selectOption('North');
  await page.getByLabel(/^Temperature/).fill('32');
  await page.getByLabel(/^Temperature/).press('Tab');
  await page.getByText(/^Predicted race-day time: /).waitFor();
  await page.getByText(/The heat takes about 6% off/).waitFor();
  await page.getByLabel(/^Used to the heat/).selectOption('yes');
  await page.getByText(/The heat takes about 1% off/).waitFor();
  await page.locator('.plan-pacing').scrollIntoViewIfNeeded();
  await shot(page, 'rehearsal-plan');
  await page.getByRole('button', { name: 'Try without a trainer' }).click();
  await page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });
  const reminded = await page.evaluate(() => {
    const ride = window.__ride;
    ride.hold();
    const { plan, session } = ride.o;
    const texts = [];
    const { planCard } = ride;
    const { remind } = Object.getPrototypeOf(planCard);
    planCard.remind = (r) => { texts.push(r); remind.call(planCard, r); };
    const until = (seconds) => { while (session.time < seconds && !session.crossed) ride.step(1, { power: plan.target(session.distance) + (session.distance > 3000 ? 40 : 0), cadence: 88, hr: 150 }); };
    until(1210);
    ride.drawOnce();
    return texts;
  });
  assert.deepEqual(reminded, [{ carbs: 0, fluid: 150 }, { carbs: 20, fluid: 0 }]);
  assert.ok(await page.evaluate(() => window.__spoken.some(([text]) => text === 'Eat 20 grams of carbs.')), 'says when to eat');
  await page.locator('.fuel-now', { hasText: 'Eat 20 grams of carbs' }).waitFor();
  await drawn(page);
  await shot(page, 'rehearsal-ride');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText(/^In the race-day weather you entered, the plan takes /).waitFor();
  await page.getByText(/^You were close to the target \d+% of the time, over it \d\d% /).waitFor();
  assert.equal(await page.locator('.pacing-review tbody td.high').count(), 2, 'shows where it was too hard');
  await page.locator('.pacing-review').scrollIntoViewIfNeeded();
  await shot(page, 'rehearsal-review');
  await page.getByRole('button', { name: 'Delete ride' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete ride' }).click();
  await page.getByRole('navigation').waitFor();
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByRole('button', { name: /^Ironman Mont-Tremblant/ }).click();

  // Set an FTP, build a workout and save it.
  await page.getByRole('navigation').getByRole('button', { name: 'Workouts' }).click();
  const group = async (name) => {
    const d = page.locator('.course-list details', { has: page.locator('summary strong', { hasText: new RegExp(`^${name}$`) }) });
    if (!(await d.evaluate((e) => e.open))) await d.locator('summary').click();
  };
  await page.getByLabel('Your FTP (watts)').fill('250');
  await page.getByLabel('Your FTP (watts)').press('Tab');
  await group('Sweet spot');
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

  // Import two workouts beside a broken file, then start a plan.
  const files = { good: '<workout_file><name>From Zwift</name><workout><SteadyState Duration="600" Power="0.8"/></workout></workout_file>', bad: '<gpx/>' };
  fs.writeFileSync(path.join(dir, 'percent.mrc'), '[COURSE HEADER]\nMINUTES PERCENT\n[END COURSE HEADER]\n[COURSE DATA]\n0 70\n12 70\n[END COURSE DATA]');
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, `${name}.zwo`), text);
  await app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); },
    [...Object.keys(files).map((n) => path.join(dir, `${n}.zwo`)), path.join(dir, 'percent.mrc')]);
  await page.getByRole('button', { name: 'Import workouts' }).click();
  await page.getByText('2 imported. These could not be read: bad: This is not a Zwift workout file.').waitFor();
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByText('10 min at 80% (200 W)').waitFor();
  await page.getByRole('button', { name: /^Raise your FTP/ }).click();
  await page.getByRole('button', { name: 'Start plan' }).click();
  await page.getByLabel('Week 1, Sweet spot 3 × 10 done').check();
  await page.getByText('Week 1 of 6, 1 of 18 rides done').waitFor();
  // Bring the first ride forward to today, a day at a time.
  const firstDay = () => page.evaluate(async () => {
    const [y, m, d] = (await window.api.plan()).days['1.1'].split('-').map(Number);
    const now = new Date();
    return Math.round((new Date(y, m - 1, d) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400_000);
  });
  const earlier = page.getByRole('button', { name: 'Ramp FTP test, a day earlier' });
  const weekday = (new Date().getDay() + 6) % 7;
  let week = 0; // the one on screen
  for (let left = await firstDay(); left > 0; left--) {
    for (const to = Math.floor((weekday + left) / 7); week !== to; week += Math.sign(to - week)) {
      await page.getByRole('button', { name: to > week ? 'The week after' : 'The week before' }).click();
    }
    await earlier.click();
    while ((await firstDay()) >= left) await new Promise((r) => { setTimeout(r, 50); });
  }
  if (week) await page.getByRole('button', { name: 'The week before' }).click();
  await shot(page, 'plan');
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByText('Next in your plan, Raise your FTP, week 1.').waitFor();
  await shot(page, 'home-plan');
  await page.getByRole('button', { name: 'Open workout' }).click();

  // Look at a plan built back from a race, without starting it, then go back to the ramp test.
  await page.getByRole('button', { name: /^Plan for a race/ }).click();
  await page.getByLabel('Name of the race').fill('Ironman Lake Placid');
  await page.getByLabel('Name of the race').press('Tab');
  const raceDay = new Date(Date.now() + 100 * 86400_000).toISOString().slice(0, 10);
  await page.getByLabel('Race date').fill(raceDay);
  await page.getByLabel('Race date').press('Tab');
  await page.getByText(/^1[345] weeks, from /).waitFor();
  await page.getByText('Race week', { exact: true }).waitFor();
  await shot(page, 'race-plan');
  await page.getByRole('button', { name: /^Raise your FTP/ }).click();

  // Ride the ramp test to its result, as if on a trainer.
  await group('FTP tests');
  await page.getByText('Ramp FTP test').first().click();
  await shot(page, 'ramp');
  await page.getByRole('button', { name: 'Try without a trainer' }).click({ timeout: 120000 }); // building the course holds the page up
  await page.locator('section.ride .workout-progress').waitFor({ timeout: 120000 });
  assert.equal(await page.locator('.pace-card').count(), 0, 'a workout sets the power, not a pace group');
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
  const steps = await page.evaluate(() => window.__spoken.map(([text]) => text));
  assert.ok(steps.some((t) => /^Next: Ramp step \d+\. 1 minute, 360 watts\.$/.test(t)), `said ${steps.join(' ')}`);
  await shot(page, 'ramp-ride');
  await page.evaluate(() => { window.__ride.step(8, { power: 0, cadence: 0, hr: 150 }); });
  await page.getByText('Your FTP is now 260 W. It was 250 W.').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__ride.frame(); });
  await drawn(page);
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText('FTP result: 260 W (250 W before the test).').waitFor();
  await page.getByText(/steps within 5% of the target/).waitFor();
  await page.getByText('Every step').click();
  await shot(page, 'ramp-summary');
  await page.getByText(/^Your best in six weeks for .*1 min/).scrollIntoViewIfNeeded();
  await shot(page, 'power-curve');
  assert.deepEqual((await page.evaluate(() => window.api.plan())).done, ['1.1', '1.2']);
  assert.equal((await page.evaluate(() => window.api.settings())).ftp, 260);
  await page.getByRole('button', { name: 'Go back to 250 W' }).click();
  await page.getByText('Your FTP is back at 250 W.').waitFor();
  assert.equal((await page.evaluate(() => window.api.settings())).ftp, 250);
  await page.getByRole('button', { name: 'Delete ride' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete ride' }).click();
  await page.getByRole('navigation').waitFor();
  assert.equal((await page.evaluate(() => window.api.rides())).filter((r) => r.workout).length, 0);

  // A strong ride offers a higher FTP, and a weekly goal is kept.
  await page.getByRole('navigation').getByRole('button', { name: 'Past rides' }).click();
  await page.getByLabel('Weekly goal', { exact: true }).fill('3');
  await page.getByLabel('Weekly goal', { exact: true }).press('Tab');
  await page.getByText(/ of 3 hours this week/).waitFor();
  assert.deepEqual((await page.evaluate(() => window.api.settings())).weeklyGoal, { unit: 'hours', amount: 3 });
  await shot(page, 'goal');
  // Heart rate drift shows for each steady ride, and one that cannot tell says why.
  await page.getByText(/^[34]\.\d% on /).waitFor();
  assert.equal(await page.locator('.drift-plot i').count(), 3);
  await page.locator('.drift-plot i').first().hover();
  await page.getByText(/^[89]\.\d% on /).waitFor();
  await page.getByText('Every reading').click();
  await page.locator('section.heart-drift').scrollIntoViewIfNeeded();
  await shot(page, 'drift-history');
  await page.getByRole('button', { name: 'Summary' }).nth(2).click();
  await page.getByText(/^Heart rate drift: [34]\.\d%$/).waitFor();
  await page.locator('.heart-drift').scrollIntoViewIfNeeded();
  await shot(page, 'drift');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Summary' }).nth(1).click(); // the try-out is newer
  await page.getByText('Heart rate drift: no reading').waitFor();
  await page.getByText('points to about 276 W. Yours is set to 250 W.').waitFor();
  await shot(page, 'ftp-suggestion');
  await page.getByRole('button', { name: 'Use 276 W' }).click();
  await page.getByText('Your FTP is now 276 W.').waitFor();
  assert.equal((await page.evaluate(() => window.api.settings())).ftp, 276);
  await page.getByRole('button', { name: 'Done' }).click();

  // Race the first round of a season to its finish, as if on a trainer.
  await page.getByRole('navigation').getByRole('button', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Start the season' }).click();
  await page.getByRole('heading', { name: /^Race 1 of 6: / }).waitFor();
  await page.getByRole('button', { name: 'Try without a trainer' }).click({ timeout: 120000 });
  await page.locator('section.ride .pace-card').waitFor({ timeout: 120000 });
  await page.evaluate(() => {
    const ride = window.__ride;
    const { session } = ride.o;
    ride.hold();
    ride.o.demo = false;
    session.opts.header.demo = false;
    ride.o.devices.setLoad = () => {};
    const second = () => { ride.gradeAt = -1e9; ride.step(1, { power: 300, cadence: 90, hr: 150 }); };
    while (session.time < 100) second();
    ride.drawOnce();
  });
  await drawn(page);
  await page.locator('.pace-card', { hasText: /^Race: \d+(st|nd|rd|th) of 15/ }).waitFor();
  await shot(page, 'race');
  await page.evaluate(() => {
    const ride = window.__ride;
    while (!ride.o.session.crossed) { ride.gradeAt = -1e9; ride.step(1, { power: 300, cadence: 90, hr: 150 }); }
  });
  await page.evaluate(() => { window.__ride.drawOnce(); });
  await drawn(page);
  await page.getByRole('button', { name: 'End and save ride' }).first().click(); // on the finish card
  assert.ok(await page.evaluate(() => window.__spoken.some(([text]) => /^You finished \d+\w\w in /.test(text))), 'says the result');
  await page.getByText(/^Season race 1: /).waitFor();
  await shot(page, 'race-summary');

  // Watch the race back with everyone in it, and keep a clip.
  await page.getByRole('button', { name: 'Watch replay' }).click();
  await page.locator('.replay-bar').waitFor({ timeout: 120000 });
  const replayed = await page.evaluate(() => {
    const replay = window.__replay;
    replay.hold();
    replay.film('roadside');
    replay.seek(100);
    replay.advance(1);
    const { playback, world: filmed } = replay;
    return { distance: playback.distance, riders: playback.bots.bots.length, triangles: filmed.drawn.triangles, camera: filmed.viewpoint.camera.position.length() };
  });
  assert.equal(replayed.riders, 14, 'the riders of the race are back');
  assert.ok(replayed.distance > 300 && replayed.triangles > 100000, `replayed ${JSON.stringify(replayed)}`);
  assert.ok(replayed.camera > 6, 'the camera stands beside the road, away from the rider');
  // The same moment can be chosen twice in a row.
  const place = () => page.evaluate(() => window.__replay.playback.distance);
  await page.getByLabel('Go to').selectOption({ index: 1 });
  const moment = await place();
  await page.evaluate(() => { window.__replay.seek(100); window.__replay.advance(1); });
  assert.notEqual(await place(), moment);
  await page.getByLabel('Go to').selectOption({ index: 1 });
  assert.equal(await place(), moment);
  await page.evaluate(() => { window.__replay.seek(100); window.__replay.advance(1); });
  await page.evaluate(() => { window.__replay.world.renderer.getContext().finish(); });
  await shot(page, 'replay');
  await page.evaluate(() => window.__replay.saveClip(0.1));
  await page.getByText('Clip saved in your Videos folder').waitFor();
  const [clip, ...others] = fs.readdirSync(path.join(dir, 'clips'));
  assert.match(clip, /^\d{4}-\d\d-\d\d \d{6} .+\.mp4$/);
  assert.equal(others.length, 0);
  const video = await new Input({ formats: ALL_FORMATS, source: new BufferSource(fs.readFileSync(path.join(dir, 'clips', clip))) }).getPrimaryVideoTrack();
  assert.deepEqual([video.codec, video.displayWidth, video.displayHeight, (await video.computePacketStats()).packetCount], ['avc', 1920, 1080, 3]);
  await page.keyboard.press('Escape');
  await page.locator('section.replay').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('heading', { name: /^Race 2 of 6: / }).waitFor();
  assert.equal(await page.locator('.season-tables > div').nth(1).locator('tbody tr').count(), 15);
  assert.equal(await page.getByText(/^(You|They) lead 1 to 0$/).count(), 14);
  await shot(page, 'season');

  // Follow the race plan, miss a ride, and accept the changed plan.
  await page.getByRole('navigation').getByRole('button', { name: 'Workouts' }).click();
  await page.getByRole('button', { name: /^Plan for a race/ }).click();
  await page.getByRole('button', { name: 'Start plan' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Start this plan' }).click();
  await page.getByText(/^Race day is /).waitFor();
  const yesterday = await page.evaluate(async () => {
    const plan = await window.api.plan();
    const d = new Date();
    d.setDate(d.getDate() - 1);
    plan.days['1.1'] = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await window.api.savePlan(plan);
    return plan.days['1.1'];
  });
  await page.reload();
  await page.getByText('Change your plan?').waitFor();
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await shot(page, 'plan-change');
  await page.getByRole('button', { name: 'Change the plan' }).click();
  await page.getByText('Change your plan?').waitFor({ state: 'detached' });
  const { race, settled } = await page.evaluate(() => window.api.plan());
  assert.equal(race.name, 'Ironman Lake Placid');
  assert.deepEqual(settled, [`missed 1.1 on ${yesterday}`]);

  // Set off from Keene on connected roads, choose a way at the first junction and end up on that road.
  await page.getByRole('navigation').getByRole('button', { name: 'Ride', exact: true }).click();
  await page.getByRole('button', { name: /^Lake Placid Roads/ }).click();
  await page.getByLabel('Start in').selectOption({ label: 'Keene' });
  await page.getByText(/^23\d\.\d km of roads, 43 junctions\. Choose/).waitFor();
  await shot(page, 'roads');
  await page.getByRole('button', { name: 'Try without a trainer' }).click({ timeout: 120000 });
  await page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });
  const chosen = await page.evaluate(() => {
    const ride = window.__ride;
    const { session } = ride.o;
    ride.hold();
    const second = () => ride.step(1, { power: 250, cadence: 90, hr: 150 });
    while (session.junction.distance > 150) second();
    const { ways, picked } = session.junction;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: picked ? 'ArrowLeft' : 'ArrowRight' }));
    const now = session.junction.picked;
    ride.drawOnce();
    return { moved: now - picked, ways: ways.length, name: ways[now].name };
  });
  await drawn(page);
  assert.ok(chosen.ways > 1 && Math.abs(chosen.moved) === 1, 'the arrow keys choose a way');
  await page.locator('.turn-card .way.on', { hasText: chosen.name }).waitFor();
  await shot(page, 'junction');
  const onto = await page.evaluate(() => {
    const ride = window.__ride;
    const { session } = ride.o;
    const until = session.distance + session.junction.distance + 60;
    while (session.distance < until) ride.step(1, { power: 250, cadence: 90, hr: 150 });
    ride.drawOnce();
    return session.course.roadName(session.distance);
  });
  await drawn(page);
  assert.equal(onto, chosen.name);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__ride.frame(); });
  await drawn(page);
  await page.getByRole('button', { name: 'End and save ride' }).click();
  await page.getByText('Saved.').waitFor();
  await shot(page, 'roads-summary');
  const { route } = await page.evaluate(async () => (await window.api.rides()).find((r) => r.route));
  assert.ok(route.length >= 2, 'the ride keeps the way it took');
  await page.getByRole('button', { name: 'Done' }).click();
  assert.deepEqual(errors, []);
  console.log(`App check passed: ${Math.round(state.distance)} m ridden, ${fits[0]} saved.`);
} catch (e) {
  failed = true;
  console.error(e, errors);
} finally {
  world.close();
  // A failed check can leave a ride going, and closing would then wait for an answer.
  if (failed) await cutOff(app);
  else await app.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
