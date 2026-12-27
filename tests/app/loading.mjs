/**
 * Times how long the app takes to open and to get a course ready to ride.
 * The first ride has its shaders made; for later ones the graphics driver may remember them, as it does between starts.
 * Usage: npm run build, then node tests/app/loading.mjs [course name] [past rides]
 * SOFTWARE=1 draws without a graphics card, where drawing itself takes most of the time.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './launch.mjs';

const [course = 'Ironman Lake Placid', past = '100'] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-loading-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'rides'), { recursive: true });
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ profileSet: true, weather: 'day', timeOfYear: 'summer' }));
const t = Array.from({ length: 5400 }, (_, i) => i + 1);
for (let i = 0; i < Number(past); i++) {
  fs.writeFileSync(path.join(data, 'rides', `ride-${i}.json`), JSON.stringify({
    id: `ride-${i}`, courseId: 'mirror-lake', courseName: 'Mirror Lake Loop', startedAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    startDistance: 0, demo: false, distance: 48600, seconds: 5400, ascent: 300, avgPower: 180, avgHr: 140, finished: false, efforts: [],
    samples: { t, wall: t, d: t.map((x) => x * 9), power: t.map((x) => 180 + Math.round(40 * Math.sin(x / 30))), hr: t.map(() => 140), cadence: t.map(() => 88), speed: t.map(() => 9) },
  }));
}

try {
  for (let start = 1; start <= 3; start++) {
    const from = Date.now();
    const app = await launch(dir, undefined, {}, { software: !!process.env.SOFTWARE });
    try {
      const page = await app.firstWindow();
      const go = page.getByRole('button', { name: 'Try without a trainer' });
      await go.waitFor();
      console.log(`Start ${start}: menu after ${Date.now() - from} ms, with ${past} past rides`);
      if (start === 2) continue;
      await page.getByRole('button', { name: new RegExp(`^${course}`) }).first().click();
      await new Promise((r) => { setTimeout(r, 2000); }); // a moment to look at the menu
      const ms = await page.evaluate(async (software) => {
        if (window.__ride) throw new Error('a ride is on');
        if (software) window.requestAnimationFrame = () => 0; // no further frames, which would hold up the first
        const clicked = performance.now();
        [...document.querySelectorAll('button')].find((b) => b.textContent === 'Try without a trainer').click();
        while (!window.__ride) await new Promise((r) => { setTimeout(r, 4); });
        const gl = window.__ride.world.renderer.getContext();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits until the frame is drawn
        return performance.now() - clicked;
      }, !!process.env.SOFTWARE);
      console.log(`  ${course}: riding after ${Math.round(ms)} ms`);
    } finally {
      await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
      await new Promise((r) => { setTimeout(r, 1000); });
    }
  }
} finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
