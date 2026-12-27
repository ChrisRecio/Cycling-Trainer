import * as THREE from 'three';

const PATIENCE = 20_000; // ms
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

/**
 * Hands the graphics driver every shader the scene needs, all at once. Left alone, three.js asks for each one
 * when it is first drawn and waits for it before it asks for the next; asked together, they are made side by side.
 * Set the target the scene is drawn into first, because shaders differ by it. What this returns has to be
 * disposed of once a frame is drawn, and not before, or the shaders of the shadows go with it.
 */
export function prepareShaders(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): THREE.Material[] {
  r.compile(scene, camera);
  // three.js keeps the materials it draws shadows with to itself, so these are made the way it makes its own.
  const depths = new Map<string, THREE.MeshDepthMaterial>();
  const own = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.castShadow || Array.isArray(o.material)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const cut = m.alphaToCoverage ? 0.5 : m.alphaTest;
    const side = m.shadowSide ?? SHADOW_SIDE[m.side];
    const id = `${m.map?.uuid} ${cut} ${side}`;
    let depth = depths.get(id);
    if (!depth) depths.set(id, depth = new THREE.MeshDepthMaterial({ map: m.map ?? null, alphaTest: cut, side }));
    own.set(o, m);
    o.material = depth;
  });
  // Only what throws a shadow. Anything else would get a second shader that nothing uses.
  const throwers = new THREE.Group();
  throwers.traverse = (each) => { for (const o of own.keys()) each(o); };
  throwers.traverseVisible = () => {};
  const { fog } = scene;
  scene.fog = null; // there is none in the sun's view, and shaders differ by it
  try {
    r.compile(throwers, camera, scene);
  } finally {
    scene.fog = fog;
    for (const [o, m] of own) o.material = m;
  }
  return [...depths.values()];
}

/** Settles when every shader asked for is made. The driver works on them meanwhile, and so can this program. */
export async function shadersReady(r: THREE.WebGLRenderer): Promise<void> {
  const programs = [...r.info.programs ?? []] as unknown as { isReady(): boolean }[];
  const until = performance.now() + PATIENCE;
  while (!r.getContext().isContextLost() && performance.now() < until && !programs.every((p) => p.isReady())) {
    await new Promise((done) => { setTimeout(done, 8); });
  }
}
