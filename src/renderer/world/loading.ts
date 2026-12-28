import type * as THREE from 'three';
import type { BikeId } from '../../shared/bikes';
import type { Course } from '../../shared/course';
import { loadPack, loadTexture, unpack } from './assets';
import { bikeGeometry } from './bike';
import { loadRiders, type RiderAssets } from './cyclist';
import type { HeightModel } from './ground';
import type { LandmarkData } from './landmarks';
import { loadForest, type ForestAssets } from './treeModels';

const SURFACES = ['grass', 'grass-normal', 'litter', 'litter-normal', 'rock', 'rock-normal', 'asphalt', 'asphalt-normal', 'gravel',
  'gravel-normal', 'roadwear', 'noise', 'ripples', 'rough', 'rough-road', 'clouds', 'clouds-low', 'clouds-grey'] as const;
const PICTURES = new Set<string>(['grass', 'litter', 'rock', 'asphalt', 'gravel']); // colours; the rest are data

export interface WorldAssets {
  riders: RiderAssets;
  forest: ForestAssets;
  surface: Record<(typeof SURFACES)[number], THREE.Texture>;
  land: HeightModel | null;
  landmarks: LandmarkData | null;
  unpacked: Promise<void>;
}

let landmarks: Promise<LandmarkData | null> | null = null;
let shared: Promise<Omit<WorldAssets, 'land' | 'landmarks' | 'unpacked'>> | null = null;

/** The parts that every course needs. */
function loadShared(): NonNullable<typeof shared> {
  shared ??= Promise.all([
    loadRiders(), loadForest((n, color) => loadTexture(n, { color })),
    Promise.all(SURFACES.map((n) => loadTexture(n, { color: PICTURES.has(n), repeat: !n.startsWith('clouds'), anisotropy: 12 }))),
  ]).then(([riders, forest, list]) => ({
    riders, forest, surface: Object.fromEntries(SURFACES.map((n, i) => [n, list[i]])) as WorldAssets['surface'],
  }));
  shared.catch(() => { shared = null; });
  return shared;
}

/** Reads what every course needs and builds the bikes while there is nothing else to do, so that a ride starts sooner. */
export function loadAhead(bikes: BikeId[]): void {
  const idle = () => new Promise<void>((done) => { requestIdleCallback(() => done(), { timeout: 5000 }); });
  const work = async () => {
    await idle();
    await loadShared();
    for (const id of new Set(bikes)) {
      await idle();
      bikeGeometry(id);
    }
  };
  work().catch(() => { /* the ride tries again, and says so */ });
}

/** Reads everything the ride draws. The big parts are kept for the next ride. */
export async function loadWorld(course: Course): Promise<WorldAssets> {
  const { id } = course.file;
  // Bundled courses can come with measured land around the road. Without it, hills are made up from the road's own heights.
  const reading = loadPack<Omit<HeightModel, 'decimetres' | 'trees' | 'bare'>>(`land-${id}`).catch(() => null);
  landmarks ??= fetch('./world/landmarks.json').then((r) => r.json() as Promise<LandmarkData>).catch(() => null);
  const parts = await loadShared();
  // The trees are photographed as soon as the world is made. The rest is unpacked while the land is built.
  const { leaves, bark, barkN } = parts.forest;
  const first = unpack([leaves, ...Object.values(bark)]);
  const unpacked = unpack([...Object.values(barkN), ...Object.values(parts.riders).flatMap((b) => [b.color, b.mask, b.bump]),
    ...SURFACES.filter((n) => !n.startsWith('clouds')).map((n) => parts.surface[n])]);
  const land = await reading;
  await first;
  return { ...parts, landmarks: await landmarks, land: land && { ...land.meta, ...land.arrays } as HeightModel | null, unpacked };
}
