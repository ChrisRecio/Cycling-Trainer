import * as THREE from 'three';
import type { Lake } from './ground';
import { snowAt } from './season';
import { light } from './sky';
import { area } from './solid';
import { NOISE } from './sunlight';

const GREAT = 12e6; // square metres; bigger lakes stay open, and so does the sea

/** Small lakes freeze over where the snow stays. */
export function freezes(lake: Pick<Lake, 'level' | 'rings'>): boolean {
  return lake.level > 5 && snowAt(lake.level) > 0.5 && Math.abs(area(lake.rings[0])) < GREAT;
}

/** Snow blown over ice, with dark clear patches where the wind keeps it off. */
function iceMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt;').replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvAt = position.xz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\nvarying vec2 vAt; float swept;\n${light.clouds ? '' : NOISE}`)
      .replace('#include <map_fragment>', `
        float wind = layeredNoise(vAt / vec2(70.0, 26.0));
        swept = smoothstep(0.62, 0.72, wind + 0.12 * (softNoise(vAt / 1.7) - 0.5));
        diffuseColor.rgb = mix(SNOW * (0.9 + 0.1 * layeredNoise(vAt / vec2(9.0, 2.6))),
          vec3(0.2, 0.27, 0.31) + 0.12 * softNoise(vAt / 3.0), swept);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.85, 0.16, swept);');
  };
  m.customProgramCacheKey = () => 'ice';
  return m;
}

/** Lake surfaces: a mirror of the shore and sky, broken up by two trains of moving ripples and roughened by gusts. */
export class Water {
  readonly meshes: { mesh: THREE.Mesh; lake: Lake }[] = [];
  /** From a place in the world to its spot in the mirror's picture. */
  readonly view = { value: new THREE.Matrix4() };
  private readonly frozen = new Set<THREE.Mesh>();
  private readonly plain: THREE.MeshPhysicalMaterial;
  private readonly mirrored: THREE.MeshPhysicalMaterial;
  private ice: THREE.MeshStandardMaterial | null = null;
  private readonly time = { value: 0 };
  private readonly shown = { value: null as THREE.Texture | null };

  constructor(lakes: Lake[], ripples: THREE.Texture) {
    ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping;
    this.plain = this.surface(ripples, false);
    this.mirrored = this.surface(ripples, true);
    for (const lake of lakes) {
      const [ox, oy] = lake.rings[0][0];
      const at = (ring: [number, number][]) => ring.map(([x, y]) => new THREE.Vector2(x - ox, y - oy));
      const shape = new THREE.Shape(at(lake.rings[0]));
      shape.holes.push(...lake.rings.slice(1).map((r) => new THREE.Path(at(r))));
      const g = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, lake.level, 0);
      g.computeBoundingBox();
      const ice = freezes(lake);
      const mesh = new THREE.Mesh(g, ice ? (this.ice ??= iceMaterial()) : this.plain);
      if (ice) this.frozen.add(mesh);
      mesh.receiveShadow = true;
      mesh.userData = { wx: ox, wy: oy, level: lake.level };
      this.meshes.push({ mesh, lake });
    }
  }

  private surface(ripples: THREE.Texture, mirror: boolean): THREE.MeshPhysicalMaterial {
    const m = new THREE.MeshPhysicalMaterial({ color: 0x0b1a1c, roughness: 0.07, metalness: 0, ior: 1.33 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { time: this.time, ripples: { value: ripples }, shown: this.shown, view: this.view });
      s.vertexShader = s.vertexShader.replace('#include <common>',
        '#include <common>\nvarying vec2 vAt; varying float vFar; varying vec4 vShown; uniform mat4 view;')
        .replace('#include <project_vertex>',
          '#include <project_vertex>\nvAt = position.xz; vFar = length(mvPosition.xyz); vShown = view * modelMatrix * vec4(position, 1.0);');
      s.fragmentShader = s.fragmentShader
        .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
          uniform sampler2D ripples, shown; uniform float time; varying vec2 vAt; varying float vFar; varying vec4 vShown;
          ${light.clouds ? '' : NOISE /* passing clouds bring it already */}`)
        .replace('#include <normal_fragment_maps>', `
          vec2 w = (texture2D(ripples, vAt / 23.0 + time * vec2(0.012, 0.007)).xy
            + texture2D(ripples, vAt.yx / 9.0 - time * vec2(0.017, 0.011)).xy
            + texture2D(ripples, vAt / 131.0 + time * 0.003).xy) - 1.5;
          // Gusts ruffle some of the lake and leave the rest like glass.
          float gust = smoothstep(0.42, 0.62, layeredNoise(vAt / vec2(75.0, 32.0) + time * vec2(0.02, 0.008)));
          float calm = mix(0.16, 0.05, smoothstep(30.0, 700.0, vFar)) * mix(0.4, 1.0, gust);
          normal = normalize(normal + (viewMatrix * vec4(w.x * calm, 0.0, w.y * calm, 0.0)).xyz);`)
        // The gusts are worked out after the roughness is first needed, so it is set again here.
        .replace('#include <lights_physical_fragment>', `
          roughnessFactor = mix(roughness, 0.22, smoothstep(30.0, 900.0, vFar)) * mix(0.7, 1.15, gust);
          #include <lights_physical_fragment>`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
          ${mirror ? `vec2 at = vShown.xy / vShown.w + (normal - nonPerturbedNormal).xy * vec2(0.35, 0.6);
          float smear = 0.004 + 0.02 * roughnessFactor; // ripples draw reflections out towards you
          vec3 seen = vec3(0.0);
          for (int i = -1; i < 2; i++) seen += min(texture2D(shown, clamp(at + vec2(0.0, float(i) * smear), 0.002, 0.998)).rgb, vec3(12.0));
          radiance = seen / 3.0;` : ''}`);
    };
    m.customProgramCacheKey = () => `water${mirror}`;
    return m;
  }

  /** Whether any lake can mirror its shore. */
  get open(): boolean { return this.frozen.size < this.meshes.length; }

  tick(seconds: number): void { this.time.value = seconds; }

  /** Lakes near enough to see. */
  show(x: number, y: number): void {
    for (const { mesh, lake: { box } } of this.meshes) {
      mesh.visible = Math.hypot(Math.max(box[0] - x, 0, x - box[2]), Math.max(box[1] - y, 0, y - box[3])) < 5000;
    }
  }

  /** The picture of the mirrored world, for the chosen lake. */
  reflect(picture: THREE.Texture): void { this.shown.value = picture; }

  /** The closest lake in view, within `reach` metres and below the eye. */
  nearest(eye: THREE.Vector3, view: THREE.Frustum, reach: number): THREE.Mesh | null {
    let best: THREE.Mesh | null = null;
    let least = reach;
    const box = new THREE.Box3();
    for (const { mesh } of this.meshes) {
      if (!mesh.visible || this.frozen.has(mesh)) continue;
      box.copy(mesh.geometry.boundingBox!).translate(mesh.position);
      const away = box.distanceToPoint(eye);
      if (away >= least || box.max.y > eye.y || !view.intersectsBox(box)) continue;
      best = mesh;
      least = away;
    }
    return best;
  }

  /** Only one lake at a time shows the mirrored world; the others show the sky. */
  choose(lake: THREE.Mesh | null): void {
    for (const { mesh } of this.meshes) if (!this.frozen.has(mesh)) mesh.material = mesh === lake ? this.mirrored : this.plain;
  }
}
