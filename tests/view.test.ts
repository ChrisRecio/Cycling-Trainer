import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Eyeline } from '../src/renderer/world/eyeline';
import { atLevel, simplify } from '../src/renderer/world/simplify';
import { installHaze, setWeather } from '../src/renderer/world/sky';
import { installSunlight } from '../src/renderer/world/sunlight';

const triangles = (g: THREE.BufferGeometry) => g.index!.count / 3;

describe('what the camera can see', () => {
  const eye = new Eyeline();
  eye.aim(0, 0, 0, Math.PI / 4); // looking east

  it('keeps what is ahead and drops what is behind', () => {
    expect(eye.sees(50, 0, 1)).toBe(true);
    expect(eye.sees(50, 45, 1)).toBe(true);
    expect(eye.sees(-50, 0, 1)).toBe(false);
    expect(eye.sees(0, 80, 1)).toBe(false);
    expect(eye.sees(-4, 0, 3)).toBe(true); // a crown that reaches over the camera
  });

  it('keeps a tree behind the camera whose shadow falls in front of it', () => {
    expect(eye.seesShadow(-15, 0, 30, 0, 2)).toBe(true);
    expect(eye.seesShadow(-15, 0, -30, 0, 2)).toBe(false);
  });

  it('is only worked out again after real movement', () => {
    const { version } = eye;
    eye.aim(1, 1, 0.05, Math.PI / 4);
    expect(eye.version).toBe(version);
    eye.aim(0, 0, Math.PI, Math.PI / 4);
    expect(eye.version).toBe(version + 1);
    expect(eye.sees(-50, 0, 1)).toBe(true);
  });

  it('never loses sight of something between two updates', () => {
    const e = new Eyeline();
    e.aim(0, 0, 0, 0.6);
    // Moved and turned as far as goes unnoticed, the edge of the new view is still covered.
    for (const side of [-1, 1]) {
      const edge = side * (0.6 + 0.12);
      for (const r of [5, 40, 100]) expect(e.sees(2 + Math.cos(edge) * r, 2 + Math.sin(edge) * r, 0)).toBe(true);
    }
  });
});

describe('lighter shapes for far away', () => {
  it('has fewer triangles and keeps its size', () => {
    const ball = new THREE.SphereGeometry(0.3, 64, 48);
    const lite = simplify(ball, 0.03);
    expect(triangles(lite)).toBeLessThan(triangles(ball) / 2);
    expect(triangles(lite)).toBeGreaterThan(100);
    expect(lite.attributes.position).toBe(ball.attributes.position);
    const p = lite.attributes.position;
    const top = Math.max(...Array.from(lite.index!.array, (i) => p.getY(i)));
    expect(top).toBeCloseTo(0.3, 1);
  });

  it('gives the full shape close up and makes each lighter one once', () => {
    const ball = new THREE.SphereGeometry(0.3, 64, 48);
    expect(atLevel(ball, 0)).toBe(ball);
    expect(atLevel(ball, 2)).toBe(atLevel(ball, 2));
    expect(triangles(atLevel(ball, 2))).toBeLessThan(triangles(atLevel(ball, 1)));
  });
});

describe('sunlight written into the shaders', () => {
  it('finds its place in this version of three.js, and can be taken out again', () => {
    setWeather('day');
    installHaze();
    installSunlight(85, false);
    const plain = THREE.ShaderChunk.shadowmap_pars_fragment;
    expect(plain).not.toContain('SUN_SIZE');
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('cloudShade()');
    installHaze();
    installSunlight(85, true);
    const soft = THREE.ShaderChunk.shadowmap_pars_fragment;
    expect(soft.split('SUN_SIZE = ').length).toBe(2);
    const depth = (s: string) => s.split('{').length - s.split('}').length;
    expect(depth(soft)).toBe(depth(plain));
    setWeather('rain');
    installHaze();
    installSunlight(85, false);
    expect(THREE.ShaderChunk.shadowmap_pars_fragment).toBe(plain);
    expect(THREE.ShaderChunk.lights_fragment_begin).not.toContain('cloudShade');
    setWeather('day');
  });
});
