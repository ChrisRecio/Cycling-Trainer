import * as THREE from 'three';
import { hash, smoothstep } from '../noise';
import { paint, type Point, Solid } from '../solid';
import { lighthouse } from './lighthouse';
import { BLACK, CONCRETE, RED, WHITE } from './paints';
import { Site, v } from './site';

export function vancouver(site: Site): void {
  if (!site.near(site.at(...BRIDGE_SOUTH))) return;
  lionsGate(site);
  lighthouse(site, -123.1170478, 49.3010, { tall: 9, wide: 3.6, top: 3, sides: 4, colour: WHITE, band: RED, lamp: RED });
  lighthouse(site, -123.1414382, 49.3140056, { tall: 7, wide: 3.6, top: 3, sides: 4, colour: WHITE, band: RED, lamp: RED });
  siwashRock(site);
  totemPoles(site);
}

const { lerp } = THREE.MathUtils;
const BRIDGE_SOUTH: Point = [-123.1419028, 49.3118075];
const BRIDGE_NORTH: Point = [-123.1308831, 49.323792];
// Lions Gate Bridge: 473 metres between towers 111 metres high, and 187 metres to each side.
const SIDE_SPAN = 187;
const MAIN_SPAN = 473;
const FIRST = SIDE_SPAN + 38;
const SECOND = FIRST + MAIN_SPAN;
const MID = (FIRST + SECOND) / 2;
const TOWER = 110;
const GREEN = paint(0.2, 0.33, 0.24);

/** A height for every place along the bridge. */
type Line = (t: number) => number;
/** A point `t` metres along the bridge, `h` high and `s` metres to its left. */
type Place = (t: number, h: number, s?: number) => THREE.Vector3;

function lionsGate(site: Site): void {
  const [south, north] = [site.at(...BRIDGE_SOUTH), site.at(...BRIDGE_NORTH)];
  const long = Math.hypot(north[0] - south[0], north[1] - south[1]);
  const u: Point = [(north[0] - south[0]) / long, (north[1] - south[1]) / long];
  site.glimpse([south[0] + u[0] * 460, south[1] + u[1] * 460], 1600, 7);
  site.place(south, 11000, ({ solid }) => {
    const point: Place = (t, h, s = 0) => v(u[0] * t - u[1] * s, h, u[1] * t + u[0] * s);
    const [low, end] = [site.height(south), site.height(north)];
    const deck: Line = (t) => (t < MID ? lerp(low + 1, 66, smoothstep(-60, MID, t)) : lerp(66, end + 7, smoothstep(MID, long + 150, t)));
    bridgeDeck(solid, point, deck, long);
    bridgeCables(solid, point, deck);
    for (const t of [FIRST, SECOND]) bridgeTower(solid, point, t, u);
    for (let t = SECOND + SIDE_SPAN; t < long - 20; t += 45) {
      const foot = site.height([south[0] + u[0] * t, south[1] + u[1] * t]) - 4;
      for (const s of [-5, 5]) solid.beam(point(t, foot, s), point(t, deck(t) - 4, s), 1.6, CONCRETE);
    }
  });
}

const BAY = MAIN_SPAN / 36;

/** The road with its railings and the trusses under it. */
function bridgeDeck(solid: Solid, point: Place, deck: Line, long: number): void {
  for (let t = 0; t < long; t += BAY) {
    const n = Math.min(long, t + BAY);
    solid.beam(point(t, deck(t)), point(n, deck(n)), 12.2, paint(0.13, 0.135, 0.14), 0.7);
    for (const s of [-6, 6]) {
      solid.beam(point(t, deck(t) + 1.2, s), point(n, deck(n) + 1.2, s), 0.35, GREEN);
      solid.beam(point(t, deck(t) - 4, s), point(n, deck(n) - 4, s), 0.6, GREEN);
      solid.beam(point(t, deck(t) - 4, s), point(n, deck(n), s), 0.4, GREEN);
    }
  }
}

function bridgeCables(solid: Solid, point: Place, deck: Line): void {
  const cable: Line = (t) => {
    if (t < FIRST) return lerp(deck(38), TOWER, (t - 38) / SIDE_SPAN);
    if (t > SECOND) return lerp(TOWER, deck(SECOND + SIDE_SPAN), (t - SECOND) / SIDE_SPAN);
    return deck(MID) + 3 + (TOWER - deck(MID) - 3) * ((t - MID) / (MAIN_SPAN / 2)) ** 2;
  };
  for (let t = 38; t < SECOND + SIDE_SPAN - 1; t += BAY) {
    for (const s of [-6.4, 6.4]) {
      solid.beam(point(t, cable(t), s), point(t + BAY, cable(t + BAY), s), 0.55, GREEN);
      if (cable(t) - deck(t) > 3) solid.beam(point(t, deck(t), s), point(t, cable(t), s), 0.16, GREEN);
    }
  }
}

function bridgeTower(solid: Solid, point: Place, t: number, u: Point): void {
  for (const s of [-1, 1]) solid.beam(point(t, -12, s * 9), point(t, 111, s * 6.8), 3, GREEN);
  solid.box(u[0] * t, u[1] * t, -12, 6, 12, 32, Math.atan2(u[1], u[0]), CONCRETE);
  for (const h of [20, 48, 76, 109]) solid.beam(point(t, h, -8.6 + h * 0.018), point(t, h, 8.6 - h * 0.018), 2, GREEN);
  for (const h of [20, 76]) for (const s of [-1, 1]) solid.beam(point(t, h, s * 8), point(t, h + (h > 50 ? 33 : 28), -s * 7.4), 1, GREEN);
}

/** Siwash Rock, 18 metres of lava standing in the tide, with a few firs on top. */
function siwashRock(site: Site): void {
  const rock = site.at(-123.1560181, 49.3087515);
  site.glimpse(rock, 420);
  site.place(rock, 4000, ({ solid }) => {
    const spot = site.ground.sample(...rock);
    const h = spot.lake ? spot.lake.level : spot.height - 1;
    const g = new THREE.IcosahedronGeometry(1, 4);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const rough = 1 + 0.22 * Math.sin(x * 5 + y * 3) * Math.cos(z * 6 - y * 2) + 0.1 * Math.sin(y * 17 + x * 9);
      p.setXYZ(i, x * 5 * rough * (1.1 - y * 0.35), y * 10 + 7.5, z * 4.4 * rough * (1.1 - y * 0.35));
    }
    g.computeVertexNormals();
    solid.add(g, new THREE.Matrix4().setPosition(0, h, 0), paint(0.17, 0.155, 0.135));
    for (const [x, y, t] of [[0.6, 0.4, 5], [-1.4, 0.8, 3.6], [0.4, -1.3, 3]]) {
      for (let k = 0; k < 3; k++) solid.turned(x, y, h + 16 + t * k * 0.24, [[t * (0.28 - k * 0.07), 0], [0, t * 0.5]],
        paint(0.03, 0.06, 0.028), 9);
    }
  });
}

const TINTS = [
  paint(0.4, 0.05, 0.03), paint(0.02, 0.022, 0.025), paint(0.55, 0.52, 0.45), paint(0.03, 0.2, 0.17), paint(0.42, 0.27, 0.12),
    paint(0.55, 0.33, 0.03),
];
const CEDAR = paint(0.24, 0.15, 0.085);

/** The nine totem poles at Brockton Point: carved figures stacked to different heights. */
function totemPoles(site: Site): void {
  const poles = site.at(-123.12104, 49.29898);
  site.place(poles, 1200, ({ solid }) => {
    const [nx, ny] = site.facing(poles);
    for (let k = 0; k < 9; k++) {
      const across = (k - 4) * 4.2;
      const x = -ny * across + nx * 1.4 * Math.sin(k * 2);
      const y = nx * across + ny * 1.4 * Math.sin(k * 2);
      totemPole(solid, k, [x, y], site.height([poles[0] + x, poles[1] + y]), [nx, ny]);
    }
  });
  site.ground.clear(poles, 24);
}

/** The `k`th pole, standing at x, y and looking along nx, ny. */
function totemPole(solid: Solid, k: number, [x, y]: Point, base: number, [nx, ny]: Point): void {
  const tall = 5.5 + 7 * hash(k, 61);
  const figures = Math.round(tall / 1.9);
  const size = tall / figures;
  const face = Math.atan2(ny, nx);
  const f = (out: number, side: number): Point => [x + nx * out - ny * side, y + ny * out + nx * side];
  solid.turned(x, y, base - 1, [[0.42, 0], [0.42, 1], [0.34, tall + 1], [0, tall + 1]], CEDAR, 12);
  for (let i = 0; i < figures; i++) {
    const low = base + (i * tall) / figures;
    const tint = TINTS[Math.floor(hash(k * 9 + i, 62) * TINTS.length)];
    const other = TINTS[Math.floor(hash(k * 9 + i, 63) * TINTS.length)];
    solid.turned(x, y, low + size * 0.12, [[0.36, 0], [0.5, size * 0.12], [0.5, size * 0.62], [0.37, size * 0.76]], tint, 12);
    for (const s of [-1, 1]) {
      solid.box(...f(0.47, s * 0.2), low + size * 0.6, low + size * 0.72, 0.12, 0.2, face, WHITE);
      solid.box(...f(0.53, s * 0.2), low + size * 0.63, low + size * 0.69, 0.06, 0.09, face, BLACK);
      solid.box(...f(0.4, s * 0.42), low + size * 0.18, low + size * 0.42, 0.3, 0.16, face, other);
    }
    if (hash(k * 9 + i, 64) < 0.5) {
      const [bx, by] = f(0.72, 0);
      const beak = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, face, -Math.PI / 2 - 0.35, 'YXZ'));
      solid.add(new THREE.ConeGeometry(0.17, 0.75, 6), beak.setPosition(bx, low + size * 0.48, -by), TINTS[5]);
    } else solid.box(...f(0.5, 0), low + size * 0.44, low + size * 0.5, 0.12, 0.5, face, RED);
  }
  if (k % 3) return;
  // A thunderbird with open wings.
  for (const s of [-1, 1]) solid.box(...f(0.05, s * 1.1), base + tall - 1.2, base + tall - 0.3, 0.14, 1.7, face, TINTS[k % 2 ? 3 : 0]);
}
