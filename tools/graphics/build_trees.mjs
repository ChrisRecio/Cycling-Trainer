/**
 * Grows the forest's trees with ez-tree (MIT) at two levels of detail.
 * Usage: node build_trees.mjs <@dgreenheck/ez-tree package folder>
 * Writes src/renderer/public/world/trees.pack.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(process.argv[2]);
const out = path.join(here, '../../src/renderer/public/world/trees.pack');
// ez-tree loads its own copies of the textures, which only a browser can do. Geometry needs none.
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };
const threeUrl = import.meta.resolve('three');
registerHooks({ resolve: (s, c, next) => (s === 'three' ? { url: threeUrl, shortCircuit: true, format: 'module' } : next(s, c)) });
const { Tree } = await import(pathToFileURL(path.join(pkg, 'build/ez-tree.es.js')).href);
const preset = (n) => JSON.parse(fs.readFileSync(path.join(pkg, `src/lib/presets/${n}.json`), 'utf8'));

// Leaf picture: 0 ash, 1 aspen, 2 oak, 3 pine, as laid out in leaves.webp.
const KINDS = [
  { name: 'fir', from: 'pine_medium', height: 15, bark: 'pine', leaf: 3, group: 'conifer', keep: 0.4, change: (o) => {
    o.branch.children[0] = 120; o.branch.length[1] = 17; o.branch.start[1] = 0.1; o.branch.angle[1] = 104; o.leaves.count = 24; o.leaves.size = 2.3; o.leaves.angle = 32; o.branch.radius[0] = 0.8; } },
  { name: 'spruce', from: 'pine_medium', height: 18, bark: 'pine', leaf: 3, group: 'conifer', keep: 0.4, change: (o) => {
    o.seed = 4711; o.branch.children[0] = 125; o.branch.length[1] = 20; o.branch.start[1] = 0.13; o.branch.angle[1] = 114; o.leaves.count = 24; o.leaves.size = 2.5; o.leaves.angle = 38; o.branch.radius[0] = 0.85; } },
  { name: 'pine', from: 'pine_large', height: 23, bark: 'pine', leaf: 3, group: 'conifer', keep: 0.4, change: (o) => { o.seed = 99; o.leaves.size *= 1.5; } },
  { name: 'maple', from: 'oak_medium', height: 14, bark: 'oak', leaf: 2, group: 'broad', keep: 0.4, change: (o) => { o.leaves.size *= 1.12; } },
  { name: 'ash', from: 'ash_medium', height: 15, bark: 'oak', leaf: 0, group: 'broad', keep: 0.4, change: (o) => { o.leaves.size *= 1.35; } },
  { name: 'oak', from: 'oak_large', height: 17, bark: 'oak', leaf: 2, group: 'broad', keep: 0.35, change: (o) => { o.seed = 777; o.leaves.size *= 1.1; } },
  { name: 'birch', from: 'aspen_medium', height: 14, bark: 'birch', leaf: 1, group: 'broad', keep: 0.45, change: (o) => {
    o.branch.children[0] = 17; o.branch.start[1] = 0.32; o.branch.length[1] = 11; o.branch.children[1] = 4; o.leaves.count = 13; o.leaves.size = 3.1; } },
  { name: 'bush', from: 'bush_1', height: 2.2, bark: 'oak', leaf: 0, group: 'bush', keep: 0.4, change: () => {} },
];

const arrays = {};
const kinds = [];
for (const k of KINDS) {
  const options = preset(k.from);
  k.change(options);
  const t = new Tree();
  t.loadFromJson(options);
  const top = t.leaves.verts.reduce((m, v, i) => (i % 3 === 1 ? Math.max(m, v) : m), 0);
  const s = k.height / top;
  const wood = { p: t.branches.verts.map((v) => v * s), n: t.branches.normals, uv: t.branches.uvs, i: t.branches.indices };
  // Rebuild leaf cards from their corners so they can be thinned and lit as one soft crown.
  const cards = [];
  for (let v = 0; v < t.leaves.verts.length; v += 12) cards.push(t.leaves.verts.slice(v, v + 12).map((x) => x * s));
  const mid = (c) => [0, 1, 2].map((a) => (c[a] + c[a + 3] + c[a + 6] + c[a + 9]) / 4);
  const centres = cards.map(mid);
  const radiusAt = new Map();
  const slot = (y) => Math.floor((y / k.height) * 14);
  for (const c of centres) radiusAt.set(slot(c[1]), Math.max(radiusAt.get(slot(c[1])) ?? 0.3, Math.hypot(c[0], c[2])));
  const lowest = Math.min(...centres.map((c) => c[1]));
  const crown = k.group === 'conifer' ? null : (lowest + k.height) / 2;

  const leaves = (list, grow) => {
    const r = { p: [], n: [], uv: [], shade: [], i: [] };
    for (const j of list) {
      const c = cards[j];
      const m = centres[j];
      const out = Math.min(1, Math.hypot(m[0], m[2]) / radiusAt.get(slot(m[1])));
      const high = (m[1] - lowest) / (k.height - lowest);
      const nx = crown === null ? [m[0], 0.35 * Math.hypot(m[0], m[2]) + 0.15, m[2]] : [m[0], (m[1] - crown) * 0.9 + 0.5, m[2]];
      const len = Math.hypot(...nx) || 1;
      const base = r.p.length / 3;
      // Dark inside, bright at the edge and the top, as sunlight thins on its way in.
      const depth = k.group === 'conifer' ? out * 0.85 + 0.15 * high : Math.min(1, Math.max(out, high * high));
      for (let q = 0; q < 4; q++) {
        for (let a = 0; a < 3; a++) r.p.push(m[a] + (c[q * 3 + a] - m[a]) * grow);
        r.n.push(...nx.map((x) => Math.round((x / len) * 127)), 0);
        r.shade.push(Math.round(255 * (0.3 + 0.7 * Math.pow(depth, 1.3))));
      }
      const [u, v] = [(k.leaf % 2) / 2, k.leaf < 2 ? 0.5 : 0];
      for (const [x, y] of [[0, 1], [0, 0], [1, 0], [1, 1]]) r.uv.push(u + 0.004 + x * 0.492, v + 0.004 + y * 0.492);
      r.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return r;
  };
  const all = cards.map((_, i) => i);
  // Spread out with a fixed stride so both levels keep the same outline.
  const thin = (share) => all.filter((i) => ((Math.floor(i / 2) * 0.61803) % 1) < share);
  const near = leaves(all, 1);
  const far = leaves(thin(k.keep * 0.55), 1.55);

  const thick = (limit) => {
    const i = [];
    for (let a = 0; a < wood.i.length; a += 3) {
      const [p, q, r] = [wood.i[a], wood.i[a + 1], wood.i[a + 2]];
      const d = (x, y) => Math.hypot(wood.p[x * 3] - wood.p[y * 3], wood.p[x * 3 + 1] - wood.p[y * 3 + 1], wood.p[x * 3 + 2] - wood.p[y * 3 + 2]);
      if (Math.min(d(p, q), d(q, r), d(p, r)) > limit) i.push(p, q, r);
    }
    return i;
  };
  const f = (a) => new Float32Array(a);
  const n = k.name;
  arrays[`${n}.wood.position`] = f(wood.p);
  arrays[`${n}.wood.normal`] = new Int8Array(wood.n.flatMap((v, i) => (i % 3 === 2 ? [Math.round(v * 127), 0] : [Math.round(v * 127)])));
  arrays[`${n}.wood.uv`] = f(wood.uv);
  arrays[`${n}.wood.near`] = new Uint16Array(wood.i);
  arrays[`${n}.wood.far`] = new Uint16Array(thick(k.group === 'bush' ? 0.02 : 0.05));
  for (const [level, l] of [['near', near], ['far', far]]) {
    arrays[`${n}.${level}.position`] = f(l.p);
    arrays[`${n}.${level}.normal`] = new Int8Array(l.n);
    arrays[`${n}.${level}.uv`] = new Uint16Array(l.uv.map((x) => Math.round(x * 65535)));
    arrays[`${n}.${level}.shade`] = new Uint8Array(l.shade);
    arrays[`${n}.${level}.index`] = new Uint16Array(l.i);
  }
  const radius = Math.max(...centres.map((c) => Math.hypot(c[0], c[2]))) + 0.4;
  kinds.push({ name: n, group: k.group, bark: k.bark, height: k.height, radius });
  console.log(n, 'wood', wood.i.length / 3, arrays[`${n}.wood.far`].length / 3, 'leaves', all.length * 2, far.i.length / 3, 'radius', radius.toFixed(1), wood.p.length / 3, near.p.length / 3);
}

const index = [];
const chunks = [];
let offset = 0;
for (const [name, a] of Object.entries(arrays)) {
  const pad = (4 - (offset % 4)) % 4;
  chunks.push(Buffer.alloc(pad), Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  index.push({ name, type: a.constructor.name, offset: offset + pad, length: a.length });
  offset += pad + a.byteLength;
}
let head = JSON.stringify({ meta: { kinds }, arrays: index });
head = head.padEnd(Math.ceil(head.length / 4) * 4);
const lead = Buffer.alloc(8);
lead.write('CTP1');
lead.writeUInt32LE(head.length, 4);
fs.writeFileSync(out, Buffer.concat([lead, Buffer.from(head), ...chunks]));
console.log(`${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
