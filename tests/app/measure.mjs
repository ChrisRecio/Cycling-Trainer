/**
 * Measures how hard the graphics card works: in the menu, during a ride, paused, and which part of the picture costs what.
 * Needs a real graphics card, and reads its load from nvidia-smi where there is one.
 * Usage: npm run build, then node tests/app/measure.mjs [course name] [season] [metres,metres,...]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './launch.mjs';

const [course = 'Ironman Lake Placid', season = 'date', places = '1207,13900,30000'] = process.argv.slice(2);
const FRAMES = Number(process.env.FRAMES ?? 60);
const WAIT = Number(process.env.WAIT ?? 12);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-measure-'));
const wait = (s) => new Promise((r) => { setTimeout(r, s * 1000); });
const card = () => {
  try {
    return execFileSync('nvidia-smi', ['--query-gpu=name,utilization.gpu,power.draw,clocks.gr,temperature.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8' }).trim();
  } catch { return null; }
};
/** Load, watts and clock, once a second. */
async function watch(name, seconds) {
  const rows = [];
  for (let i = 0; i < seconds; i++) { await wait(1); const c = card(); if (c) rows.push(c.split(', ').slice(1).map(Number)); }
  const late = rows.slice(Math.floor(rows.length / 3));
  const mean = (k) => (late.length ? Math.round(late.reduce((s, r) => s + r[k], 0) / late.length) : '?');
  console.log(`${name}: card ${mean(0)}% busy, ${mean(1)} W, ${mean(2)} MHz, ${mean(3)} C`);
}

console.log('Card:', card() ?? 'nvidia-smi not found');
await watch('Before the app starts', 6);
const app = await launch(dir, undefined, {}, { software: !!process.env.SOFTWARE });
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('Error:', String(e)));
  await page.getByRole('button', { name: 'These are right' }).click();
  await app.evaluate(({ BrowserWindow }, full) => { const w = BrowserWindow.getAllWindows()[0]; if (full) w.setFullScreen(true); }, !process.env.SOFTWARE);
  await watch('Menu', WAIT);
  if (season !== 'date') await page.getByText('More options').click();
  if (season !== 'date') await page.getByLabel('Time of year').selectOption(season);
  await page.getByRole('button', { name: new RegExp(`^${course}`) }).first().click();
  if (process.env.SOFTWARE) await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await page.getByRole('button', { name: 'Try without a trainer' }).click({ timeout: 120000 });
  await page.locator('section.ride canvas').first().waitFor({ timeout: 120000 });
  console.log('Picture:', JSON.stringify(await page.evaluate(() => {
    const gl = window.__ride.world.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, scale: window.devicePixelRatio, card: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2') };
  })));
  const rate = () => page.evaluate(async () => {
    const { world } = window.__ride;
    const real = world.render;
    const at = [];
    const busy = [];
    world.render = function render(...a) { const t = performance.now(); at.push(t); real.apply(world, a); busy.push(performance.now() - t); };
    await new Promise((r) => { setTimeout(r, 4000); });
    world.render = real;
    const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b);
    busy.sort((a, b) => a - b);
    return `${(1000 * gaps.length / Math.max(1, at.at(-1) - at[0])).toFixed(1)} fps, 99% of frames within ${gaps[Math.floor(gaps.length * 0.99)]?.toFixed(1)} ms, longest ${gaps.at(-1)?.toFixed(1)} ms, processor ${busy[busy.length >> 1]?.toFixed(2)} ms a frame, sharpness ${Math.round(world.sharpness * 100)}%, detail ${world.detailStep}`;
  });
  if (!process.env.SOFTWARE) {
    // Every frame of the first two minutes, to find where the picture is late and whether the card or the processor was busy.
    await page.evaluate(() => {
      const { world, o } = window.__ride;
      const own = world.render;
      const rows = window.__frames = [];
      let last = 0;
      world.render = function render(...a) {
        const from = performance.now();
        own.apply(world, a);
        rows.push({ at: from, gap: last ? from - last : 0, busy: performance.now() - from, card: world.cardMs, step: world.detailStep, d: o.session.distance, shadows: world.sun.shade.drawn });
        last = from;
      };
    });
    await watch('Riding', WAIT);
    console.log('  ', await rate());
    await watch('Riding, half a minute in', WAIT);
    console.log('  ', await rate());
    await watch('Riding, two minutes in', 90);
    console.log('  ', await rate());
    const trace = await page.evaluate(() => {
      delete window.__ride.world.render;
      const rows = window.__frames;
      const mid = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
      const out = [];
      for (let from = rows[0].at; from < rows.at(-1).at; from += 5000) {
        const part = rows.filter((x) => x.at >= from && x.at < from + 5000);
        if (part.length < 2) continue;
        const cards = part.map((x) => x.card);
        out.push(`  ${String(Math.round((from - rows[0].at) / 1000)).padStart(4)} s, ${Math.round(part[0].d)} m: ${(1000 * (part.length - 1) / (part.at(-1).at - part[0].at)).toFixed(1)} fps, card ${mid(cards).toFixed(1)} ms (most ${Math.max(...cards).toFixed(1)}), `
          + `processor ${mid(part.map((x) => x.busy)).toFixed(1)} ms (most ${Math.max(...part.map((x) => x.busy)).toFixed(1)}), late frames ${part.filter((x) => x.gap > 20).length}, detail ${part.at(-1).step}, still shadows drawn ${part.at(-1).shadows - part[0].shadows} times`);
      }
      return out;
    });
    console.log(['The ride so far:', ...trace].join('\n'));
    await page.keyboard.press('Escape');
    await watch('Paused', WAIT);
    console.log('  ', await rate());
    await page.keyboard.press('Escape');
  }

  // The same frame over and over, with one thing left out at a time.
  for (const d of places.split(',').map(Number)) {
    const rows = await page.evaluate(async ([at, frames]) => {
      const ride = window.__ride;
      const { world: w } = ride;
      const { session } = ride.o;
      ride.hold();
      session.distance = at;
      session.bots.bots.forEach((b, i) => { b.d = at + 6 + i * 9 - 40; });
      ride.step(1, { power: 230, cadence: 88, hr: 150 });
      w.cut();
      // Everything at its best, whatever the ride had lowered it to.
      const best = w.quality;
      if (best) w.draw({ sharpness: 1, samples: 4, shadow: 4096, grass: 1 });
      else { w.ratio = window.devicePixelRatio; w.fit(); }
      ride.drawOnce('chase');
      const gl = w.renderer.getContext();
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const settle = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const time = async () => {
        for (let i = 0; i < Math.min(12, frames); i++) w.render(session, 0);
        settle();
        const queries = [];
        const start = performance.now();
        for (let i = 0; i < frames; i++) {
          const q = ext && gl.createQuery();
          if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          w.render(session, 0);
          if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push(q); }
          if (i % 4 === 3) settle();
        }
        settle();
        const wall = (performance.now() - start) / frames;
        const ms = [];
        for (const q of queries) {
          for (let k = 0; k < 200 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise((r) => { setTimeout(r, 5); });
          ms.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(q);
        }
        ms.sort((a, b) => a - b);
        return { gpu: ms.length ? ms[ms.length >> 1] : null, wall };
      };
      const { post, renderer: r, scenery } = w;
      const { lamp: sun, shade } = w.sun;
      const flag = (o, k, v) => () => { const old = o[k]; o[k] = v; return () => { o[k] = old; }; };
      const all = (...f) => () => { const undo = f.map((x) => x()); return () => undo.forEach((u) => u()); };
      const samples = (n) => () => { const old = post.scene.samples; const set = (v) => { post.scene.samples = v; post.scene.dispose(); }; set(n); return () => set(old); };
      const mapSize = (n) => () => { const old = sun.shadow.mapSize.x; const set = (v) => { sun.shadow.mapSize.set(v, v); sun.shadow.map?.depthTexture?.dispose(); sun.shadow.map?.dispose(); sun.shadow.map = null; shade.reset(); }; set(n); return () => set(old); };
      const sharp = (k) => () => {
        const { ratio } = w;
        const quality = best && { sharpness: 1, samples: 4, shadow: 4096, grass: 1 };
        const set = (x) => { if (quality) w.draw({ ...quality, sharpness: x }); else { w.ratio = ratio * x; w.fit(); } };
        set(k);
        return () => set(1);
      };
      const riders = () => { const old = w.riders.unmirrored.slice(0, -1); const parents = old.map((g) => g.parent); old.forEach((g) => g.removeFromParent()); return () => old.forEach((g, i) => parents[i].add(g)); };
      const gone = (o) => () => { const p = o.parent; o.removeFromParent(); return () => p.add(o); };
      const bareLeaves = (level) => () => {
        const undo = scenery.forest.pools.map(({ [level]: { veil, leaves } }) => () => {
          const p = veil.parent;
          veil.removeFromParent();
          leaves.material.depthWrite = true;
          return () => { p.add(veil); leaves.material.depthWrite = false; };
        }).map((f) => f());
        return () => undo.forEach((u) => u());
      };
      const cases = {
        'everything': () => () => {},
        'no shadow drawing': flag(r.shadowMap, 'autoUpdate', false),
        'shadow map 2048': mapSize(2048),
        'nothing receives shadow': flag(sun, 'castShadow', false),
        'all shadows drawn every frame': () => { const draw = w.render; w.render = (...a) => { shade.stale(); draw.apply(w, a); }; return () => { delete w.render; }; },
        ...(scenery.forest.pools[0].near.veil && {
          'no veil on near leaves': bareLeaves('near'),
          'no veil on farther leaves': bareLeaves('far'),
          'no veils': all(bareLeaves('near'), bareLeaves('far')),
        }),
        'smaller colours': () => {
          const t = post.scene.texture;
          const old = [t.format, t.type];
          const set = (f, k) => { t.format = f; t.type = k; post.scene.dispose(); };
          set(1022, 35899); // 11, 11 and 10 bits
          return () => set(...old);
        },
        'edges smoothed 2x': samples(2),
        'edges not smoothed': samples(0),
        'no contact shadows or beams': flag(post, 'contact', false),
        'no lake reflection': flag(w, 'mirror', null),
        'no other riders': riders,
        'no grass': gone(scenery.grass.mesh),
        'no near trees': gone(scenery.forest.near),
        'no far trees': flag(scenery.forest.far.material, 'visible', false),
        'no near land': flag(scenery.landNear, 'visible', false),
        'no far land': flag(scenery.landFar, 'visible', false),
        'no road': all(...[...scenery.roads.values()].map((g) => gone(g))),
        'no sky': gone(w.sky.mesh),
        ...(best && { 'lightest step': () => { w.draw({ sharpness: 0.55, samples: 2, shadow: 2048, grass: 0.3 }); return () => w.draw({ sharpness: 1, samples: 4, shadow: 4096, grass: 1 }); } }),
        '75% sharp': sharp(0.75),
        '50% sharp': sharp(0.5),
      };
      // Share of the pixels that clearly differ from the first case.
      let first = null;
      const differs = () => {
        w.render(session, 0);
        const [x, y] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
        const now = new Uint8Array(x * y * 4);
        gl.readPixels(0, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, now);
        first ??= now;
        if (now.length !== first.length) return null;
        let k = 0;
        for (let i = 0; i < now.length; i += 4) if (Math.max(Math.abs(now[i] - first[i]), Math.abs(now[i + 1] - first[i + 1]), Math.abs(now[i + 2] - first[i + 2])) > 12) k++;
        return (400 * k) / now.length;
      };
      const out = [];
      for (const [name, on] of Object.entries(cases)) {
        const undo = on();
        out.push({ name, ...(await time()), drawn: { ...w.drawn }, differs: differs() });
        undo();
        w.render(session, 0); // what was thrown away is made again
      }
      out.push({ name: 'everything again', ...(await time()), drawn: { ...w.drawn }, differs: differs() });
      return out;
    }, [d, FRAMES]);
    console.log(`\nAt ${d} m (${rows[0].drawn.triangles.toLocaleString('en')} triangles, ${rows[0].drawn.calls} calls)`);
    for (const x of rows) {
      const base = rows[0];
      const f = (v) => (v === null ? '    ?' : v.toFixed(2).padStart(6));
      console.log(`  ${x.name.padEnd(30)} card ${f(x.gpu)} ms, whole ${f(x.wall)} ms, saves ${x.gpu === null ? f(base.wall - x.wall) : f(base.gpu - x.gpu)}${x.differs == null ? '' : `, ${x.differs.toFixed(2)}% of the picture differs`}`);
    }
  }
} finally {
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  await wait(1);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
