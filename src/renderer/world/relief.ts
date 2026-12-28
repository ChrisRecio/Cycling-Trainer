import * as THREE from 'three';
import { hash } from './noise';

/**
 * Bumps and shine for a drawn picture: `normal` tilts the surface where the height changes, and `rough` is how matt it is.
 * `height` and `matt` are read from the picture's red and green, which the drawing function fills in.
 */
export function relief(w: number, h: number, strength: number,
  draw: (g: CanvasRenderingContext2D) => void): { normalMap: THREE.Texture; roughnessMap: THREE.Texture } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  draw(g);
  const from = g.getImageData(0, 0, w, h).data;
  const at = (x: number, y: number) => from[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  const normal = new Uint8Array(w * h * 4);
  const rough = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength; // the picture's rows run down
      const k = 127.5 / Math.hypot(dx, dy, 1);
      const i = ((h - 1 - y) * w + x) * 4;
      normal.set([127.5 + dx * k, 127.5 + dy * k, 127.5 + k, 255], i);
      rough.set([0, from[(y * w + x) * 4 + 1], 0, 255], i); // three.js reads roughness from green
    }
  }
  const make = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, w, h);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { normalMap: make(normal), roughnessMap: make(rough) };
}

/** A colour that stands for a height and how matt it is there, both 0 to 1. */
export const shade = (height: number, matt: number) => `rgb(${Math.round(height * 255)},${Math.round(matt * 255)},0)`;

/** Weathered timber: long splits and grain, for anything made of plain wood. */
export const grain = (along: 'x' | 'y') => relief(128, 256, 2.4, (g) => {
  g.fillStyle = shade(0.6, 0.86);
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 420; i++) {
    const deep = hash(i, 1) > 0.93;
    g.fillStyle = deep ? 'rgba(0,255,0,.7)' : `rgba(${hash(i, 2) > 0.5 ? '255,190' : '30,235'},0,.16)`;
    const [a, b, l] = [hash(i, 3), hash(i, 4), 20 + hash(i, 5) * 90];
    if (along === 'y') g.fillRect(a * 128, b * 256, deep ? 2 : 1, l);
    else g.fillRect(a * 128, b * 256, l, deep ? 2 : 1);
  }
});
