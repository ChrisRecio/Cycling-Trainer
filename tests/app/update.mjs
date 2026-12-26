/**
 * Lets an installed copy update itself from a folder on this machine, and waits for the new version to run.
 * Usage (Windows): node tests/app/update.mjs <installed app> <folder with the newer installer and latest.yml> <newer version>
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch } from './launch.mjs';

const [exe, feed, wanted] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-update-'));
const server = http.createServer((req, res) => {
  const file = path.join(feed, path.basename(new URL(req.url, 'http://x').pathname));
  if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-length': fs.statSync(file).size });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const powershell = (script) => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
const version = () => { try { return powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`); } catch { return ''; } };
const running = () => powershell(`@(Get-Process | Where-Object { $_.Path -eq '${exe}' }).Count`) !== '0';

let failed = false;
try {
  console.log(`Installed: ${version()}`);
  const app = await launch(dir, exe, { CYCLING_TRAINER_TEST_FEED: `http://127.0.0.1:${server.address().port}` });
  const page = await app.firstWindow();
  const button = page.getByRole('button', { name: `Restart to update to ${wanted}` });
  await button.waitFor({ timeout: 90000 }).catch(async (e) => {
    throw new Error(`No update offered: ${JSON.stringify(await page.evaluate(() => window.api.updateStatus()))}`, { cause: e });
  });
  const closed = new Promise((r) => { app.process().once('exit', r); });
  await button.click({ noWaitAfter: true }).catch(() => {}); // the window goes away under the click
  await closed;
  const until = Date.now() + 120000;
  while (!(version().startsWith(wanted) && running())) {
    if (Date.now() > until) throw new Error(`Still ${version() || 'no version'} installed, running: ${running()}`);
    await new Promise((r) => { setTimeout(r, 1000); });
  }
  console.log(`Update check passed: ${version()} is installed and running.`);
} catch (e) {
  failed = true;
  console.error(e);
}
try { powershell(`Get-Process | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`); } catch { /* already closed */ }
server.close();
process.exit(failed ? 1 : 0);
