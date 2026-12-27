import * as THREE from 'three';

/** Files made by tools/graphics: a JSON header followed by plain typed arrays. */
export interface Pack<M> { meta: M; arrays: Record<string, THREE.TypedArray> }

const ARRAYS = { Uint32Array, Uint16Array, Uint8Array, Float32Array, Int16Array, Int8Array };
const DIR = './world/';

export async function loadPack<M>(name: string): Promise<Pack<M>> {
  const r = await fetch(`${DIR}${name}.pack`);
  return readPack(await r.arrayBuffer(), name);
}

export function readPack<M>(buffer: ArrayBuffer, name: string): Pack<M> {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x31505443) throw new Error(`${name} is not an asset pack.`);
  const size = view.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size))) as {
    meta: M; arrays: { name: string; type: keyof typeof ARRAYS; offset: number; length: number }[];
  };
  const arrays: Record<string, THREE.TypedArray> = {};
  for (const a of head.arrays) arrays[a.name] = new ARRAYS[a.type](buffer, 8 + size + a.offset, a.length);
  return { meta: head.meta, arrays };
}

const loader = new THREE.TextureLoader();

export interface TextureOptions { color?: boolean; repeat?: boolean; anisotropy?: number }

export async function loadTexture(name: string, o: TextureOptions = {}): Promise<THREE.Texture> {
  const t = await loader.loadAsync(`${DIR}${name}.webp`);
  if (o.color) t.colorSpace = THREE.SRGBColorSpace;
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = o.anisotropy ?? 4;
  return t;
}

const unpacked = new Map<THREE.Texture, { packed: HTMLImageElement; bitmap: ImageBitmap }>();

/**
 * Decodes pictures on other threads, all at once. Otherwise each is decoded when it is first drawn, and everything
 * waits for it. Decoded they take a lot of memory, so call `packAgain` once the graphics card has them.
 */
export async function unpack(textures: THREE.Texture[]): Promise<void> {
  await Promise.all(textures.map(async (t) => {
    const packed = t.image as HTMLImageElement;
    if (unpacked.has(t) || !(packed instanceof HTMLImageElement)) return;
    try {
      const file = await (await fetch(packed.src)).blob();
      const bitmap = await createImageBitmap(file, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      if (unpacked.has(t)) { bitmap.close(); return; }
      unpacked.set(t, { packed, bitmap });
      t.image = bitmap;
      t.flipY = false; // it already is
    } catch { /* it is decoded when it is drawn, as any other */ }
  }));
}

/** Goes back to the packed pictures, which still serve whatever is drawn for the first time later. */
export function packAgain(): void {
  for (const [t, { packed, bitmap }] of unpacked) {
    t.image = packed;
    t.flipY = true;
    bitmap.close();
  }
  unpacked.clear();
}
