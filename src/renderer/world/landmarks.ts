import * as THREE from 'three';
import type { Course } from '../../shared/course';
import type { Ground } from './ground';
import type { Runs } from './land';
import { erie } from './landmarks/erie';
import type { Horizon } from './landmarks/horizon';
import { city, lift, resort } from './landmarks/mapped';
import { masts } from './landmarks/masts';
import { washington, whiteface } from './landmarks/northeast';
import { rainier, seattle } from './landmarks/seattle';
import { Site } from './landmarks/site';
import { skiJumps } from './landmarks/skiJumps';
import { vancouver } from './landmarks/vancouver';
import { diablo, golden, kona } from './landmarks/west';
import { RunMap } from './runs';

/**
 * Real places beside the routes, where they really stand. Outlines and lines come from tools/courses/landmarks.py;
 * the places people know by sight are drawn by hand in the landmarks folder, to their real sizes.
 */
export interface LandmarkData {
  towers: number[][];
  village: number[][];
  runs: number[][];
  slopes: number[][];
  lifts: number[][];
  rails: number[][];
  sites: Record<string, number[]>;
}

export class Landmarks {
  /** Where ski runs are cut through the woods, for the land's own material. */
  readonly runs: Runs | null;
  private readonly site: Site;
  private readonly horizon: Horizon | null;

  constructor(course: Course, ground: Ground, data: LandmarkData) {
    const site = this.site = new Site(course, ground);
    this.runs = skiRuns(site, data);
    city(site, data.towers);
    resort(site, data.village);
    for (const l of data.lifts) lift(site, site.local(l.slice(1)), l[0] === 1);
    const { sites } = data;
    skiJumps(site, sites['Intervales Base Lodge']);
    whiteface(site, sites['Whiteface Castle'], sites['Whiteface Mountain Observatory']);
    washington(site, sites, data.rails);
    diablo(site, sites['Summit Building']);
    golden(site, sites['Buffalo Bill Memorial Museum']);
    kona(site, sites['Mokuaikaua Church']);
    erie(site);
    vancouver(site);
    seattle(site);
    this.horizon = rainier(site);
    // Radio masts: Camp Fortune above the Gatineau Parkway, by its real height.
    masts(site, [[-75.8497039, 45.5025393, 219]]);
  }

  /** Each is placed by the world like a tile. */
  get groups(): THREE.Group[] { return this.site.groups; }
  get distant(): THREE.Mesh | null { return this.horizon?.mesh ?? null; }

  /** Hides what is too far away to see, for a rider at x, y. */
  show(me: { x: number; y: number; z: number }): void {
    for (const g of this.groups) {
      const { wx, wy, reach } = g.userData as { wx: number; wy: number; reach: number };
      g.visible = Math.hypot(wx - me.x, wy - me.y) < reach;
    }
    this.horizon?.aim(me);
  }

  dispose(): void {
    this.site.dispose();
    this.runs?.picture.dispose();
    this.horizon?.mesh.geometry.dispose();
  }
}

/** Tells the ground where the ski runs near the road are, and gives a picture of them for the land's material. */
function skiRuns(site: Site, data: LandmarkData): Runs | null {
  const lines = data.runs.map((r) => site.local(r)).filter((l) => site.near(l[0]));
  const fields = data.slopes.map((r) => site.local(r)).filter((l) => site.near(l[0]));
  if (!lines.length && !fields.length) return null;
  const map = new RunMap(lines, fields);
  site.ground.runs = map;
  const picture = new THREE.DataTexture(map.data, map.width, map.height, THREE.RedFormat);
  picture.unpackAlignment = 1;
  picture.magFilter = THREE.LinearFilter;
  picture.minFilter = THREE.LinearMipmapLinearFilter;
  picture.generateMipmaps = true;
  picture.anisotropy = 8;
  picture.needsUpdate = true;
  const [w, h] = [map.width * map.step, map.height * map.step];
  // The drawn world runs south where the map runs north.
  return { picture, place: new THREE.Vector4(map.x, -map.y, 1 / w, -1 / h) };
}
