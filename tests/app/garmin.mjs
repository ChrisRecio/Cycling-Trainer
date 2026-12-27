/**
 * Signs in to a stand-in for Garmin Connect and sends rides to it from the real app.
 * It shows that the app's side works. Only a real account can show that Garmin still answers this way.
 * Usage: node tests/app/garmin.mjs [path to installed app]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch } from './launch.mjs';

const packaged = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-garmin-'));
const shots = process.env.SHOTS;

/* ---------- the stand-in ---------- */

const TOKEN = 'token-1';
const received = [];
let answer = 'ok';
const server = http.createServer((req, res) => {
  const signedIn = /\bsession=yes\b/.test(req.headers.cookie ?? '');
  const reply = (status, body, headers = {}) => { res.writeHead(status, headers); res.end(body); };
  const html = { 'Content-Type': 'text/html' };
  if (req.url === '/sign-in') return reply(200, '<title>Sign in</title><form method="post" action="/login"></form><script>setTimeout(() => document.forms[0].submit(), 1000)</script>', html);
  if (req.url === '/login') return reply(302, '', { Location: '/app/import-data', 'Set-Cookie': 'session=yes; Max-Age=86400; HttpOnly; Path=/' });
  if (req.url === '/app/import-data') {
    return signedIn ? reply(200, `<title>Import</title><meta name="csrf-token" content="${TOKEN}">`, html) : reply(302, '', { Location: '/sign-in' });
  }
  if (req.url === '/gc-api/upload-service/upload/.fit' && req.method === 'POST') {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => {
      if (!signedIn || req.headers['connect-csrf-token'] !== TOKEN || answer === 'expired') return reply(401, '');
      if (answer === 'down') return reply(503, 'down');
      const body = Buffer.concat(parts);
      const failures = [];
      if (received.some((b) => fitIn(b).equals(fitIn(body)))) failures.push({ messages: [{ code: 202, content: 'Duplicate Activity.' }] });
      received.push(body);
      return reply(failures.length ? 409 : 201, JSON.stringify({ detailedImportResult: { successes: [], failures } }), { 'Content-Type': 'application/json' });
    });
    return undefined;
  }
  return reply(404, '');
});
/** The file inside a form upload. */
const fitIn = (body) => body.subarray(body.indexOf('\r\n\r\n') + 4, body.lastIndexOf('\r\n--'));
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const extra = { CYCLING_TRAINER_TEST_GARMIN: `http://127.0.0.1:${server.address().port}` };
// On Windows the app finds Edge by itself, as it would for a rider.
if (process.platform !== 'win32') extra.CYCLING_TRAINER_TEST_BROWSER = ['/usr/bin/google-chrome', '/opt/pw-browsers/chromium'].find((p) => fs.existsSync(p));

/* ---------- the app ---------- */

const ride = (id, minute, demo = false) => {
  const t = Array.from({ length: 60 }, (_, i) => i);
  const same = (v) => t.map(() => v);
  return {
    id, courseId: 'ironman-lake-placid', courseName: 'Ironman Lake Placid', startedAt: `2026-01-01T12:0${minute}:00.000Z`, startDistance: 0, demo,
    distance: 472, seconds: 59, ascent: 3, avgPower: 200, avgHr: 140, finished: false, efforts: [],
    samples: { t, wall: t, d: t.map((x) => x * 8), power: same(200), hr: same(140), cadence: same(90), speed: same(8) },
  };
};
const until = async (what, test) => {
  for (const end = Date.now() + 40000; Date.now() < end;) {
    if (await test()) return;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  throw new Error(`Timed out: ${what}`);
};
const stateOf = (page, id) => page.evaluate(async (i) => (await window.api.garminStatus()).rides[i]?.state, id);
/** The stand-in's sign-in page fills itself in, because it opens in a browser this check does not control. */
const signIn = async (page) => {
  await page.getByRole('button', { name: 'Sign in to Garmin' }).first().click();
  await until('signed in', () => page.evaluate(async () => (await window.api.garminStatus()).signedIn));
};
const open = async () => {
  const app = await launch(dir, packaged, extra);
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Ironman Lake Placid' }).waitFor();
  return { app, page };
};
const tab = (page, name) => page.getByRole('navigation').getByRole('button', { name }).click();

let app;
let page;
let failed = false;
try {
  ({ app, page } = await open());
  // Not signed in: rides are saved and nothing is sent.
  await page.evaluate((r) => window.api.endRide(r), ride('ride-1', 1));
  assert.equal(await stateOf(page, 'ride-1'), undefined);
  await tab(page, 'Settings');
  await signIn(page);
  await page.getByText('Signed in.', { exact: true }).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'garmin-settings.png') });

  // A new ride goes by itself, a try-out never does.
  await page.evaluate((r) => window.api.endRide(r), ride('ride-2', 2));
  await page.evaluate((r) => window.api.endRide(r), ride('ride-3', 3, true));
  await page.evaluate(() => window.api.garminSend('ride-3'));
  await until('ride 2 sent', async () => await stateOf(page, 'ride-2') === 'sent');
  assert.equal(received.length, 1);
  const files = fs.readdirSync(path.join(dir, 'fit')).map((f) => fs.readFileSync(path.join(dir, 'fit', f)));
  assert.ok(files.some((f) => f.equals(fitIn(received[0]))), 'the FIT file arrived unchanged');
  assert.equal(await stateOf(page, 'ride-3'), undefined);

  // An older ride is sent once, however often it is asked for.
  await page.evaluate(() => { void window.api.garminSend('ride-1'); void window.api.garminSend('ride-1'); });
  await until('ride 1 sent', async () => await stateOf(page, 'ride-1') === 'sent');
  await page.evaluate(() => window.api.garminSend('ride-1'));
  assert.equal(received.length, 2);

  // Trouble at Garmin leaves the ride saved and waiting, and the next start sends it.
  answer = 'down';
  await page.evaluate((r) => window.api.endRide(r), ride('ride-4', 4));
  await until('a reason for the failure', () => page.evaluate(async () => (await window.api.garminStatus()).rides['ride-4']?.message?.includes('having trouble')));
  assert.ok(fs.existsSync(path.join(dir, 'data', 'rides', 'ride-4.json')));
  await page.reload();
  await tab(page, 'Past rides');
  await page.getByRole('button', { name: 'Try Garmin again' }).waitFor();
  assert.equal(await page.getByText('On Garmin', { exact: true }).count(), 2);
  if (shots) await page.screenshot({ path: path.join(shots, 'garmin-history.png') });
  await app.close();
  answer = 'ok';
  ({ app, page } = await open());
  await until('ride 4 sent after a restart', async () => await stateOf(page, 'ride-4') === 'sent');
  assert.equal(received.length, 3);

  // A ride that arrived although the app never heard back counts as sent.
  await page.evaluate(() => window.api.deleteRide('ride-4'));
  await page.evaluate((r) => window.api.endRide(r), ride('ride-4', 4));
  await until('duplicate taken as sent', async () => await stateOf(page, 'ride-4') === 'sent');

  // An expired sign-in keeps the ride until the rider has signed in again.
  answer = 'expired';
  await page.evaluate((r) => window.api.endRide(r), ride('ride-5', 5));
  await until('signed out', () => page.evaluate(async () => !(await window.api.garminStatus()).signedIn));
  assert.equal(await stateOf(page, 'ride-5'), 'waiting');
  answer = 'ok';
  await page.reload(); // these rides were saved behind the screen's back
  await tab(page, 'Past rides');
  await page.locator('.history-layout > table tbody tr').first().getByRole('button', { name: 'Summary' }).click();
  await page.getByText('Garmin wants you to sign in again.').waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'garmin-summary.png') });
  await signIn(page);
  await page.getByText('Sent to Garmin Connect.').waitFor({ timeout: 40000 });

  // Closing the app halfway through sends the ride at the next start.
  await page.evaluate((r) => window.api.endRide(r), ride('ride-6', 6));
  const gone = new Promise((r) => { app.process().once('exit', r); });
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); }).catch(() => {});
  await gone;
  ({ app, page } = await open());
  await until('ride 6 sent after closing early', async () => await stateOf(page, 'ride-6') === 'sent');

  // A ride that was cut off and is left at that goes too.
  await app.close();
  const { samples, efforts, ...header } = ride('ride-7', 7);
  fs.writeFileSync(path.join(dir, 'data', 'ride-in-progress.jsonl'), `${JSON.stringify({ header })}\n${JSON.stringify({ rows: samples, efforts })}\n`);
  ({ app, page } = await open());
  await page.getByRole('button', { name: 'Leave it there' }).click();
  await until('ride 7 sent after being cut off', async () => await stateOf(page, 'ride-7') === 'sent');

  // Signing out forgets the session.
  await tab(page, 'Settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in to Garmin' }).waitFor();
  await until('session deleted', () => !fs.existsSync(path.join(dir, 'data', 'garmin-browser')));
  const kept = fs.readFileSync(path.join(dir, 'data', 'garmin.json'), 'utf8');
  assert.ok(!kept.includes('password') && !kept.includes(TOKEN));
  console.log('Garmin check passed.');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await app?.close().catch(() => {});
  server.closeAllConnections();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(failed ? 1 : 0);
