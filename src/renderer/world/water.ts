import * as THREE from 'three';
import type { Lake } from './ground';
import { SUN } from './sky';

/** Lake surfaces: sky reflections, broken up by two trains of moving ripples. */
export class Water {
  readonly meshes: { mesh: THREE.Mesh; lake: Lake }[] = [];
  private readonly material: THREE.MeshPhysicalMaterial;
  private readonly time = { value: 0 };

  constructor(lakes: Lake[], ripples: THREE.Texture) {
    ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping;
    this.material = new THREE.MeshPhysicalMaterial({ color: 0x0b1a1c, roughness: 0.07, metalness: 0, ior: 1.33 });
    this.material.onBeforeCompile = (s) => {
      s.uniforms.time = this.time;
      s.uniforms.ripples = { value: ripples };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt; varying float vFar;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvAt = position.xz; vFar = length(mvPosition.xyz);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D ripples; uniform float time; varying vec2 vAt; varying float vFar;')
        .replace('#include <normal_fragment_maps>', `
          vec2 w = (texture2D(ripples, vAt / 23.0 + time * vec2(0.012, 0.007)).xy + texture2D(ripples, vAt.yx / 9.0 - time * vec2(0.017, 0.011)).xy
            + texture2D(ripples, vAt / 131.0 + time * 0.003).xy) - 1.5;
          float calm = mix(0.16, 0.05, smoothstep(30.0, 700.0, vFar));
          normal = normalize(normal + (viewMatrix * vec4(w.x * calm, 0.0, w.y * calm, 0.0)).xyz);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.22, smoothstep(30.0, 900.0, vFar));');
    };
    void SUN;
    for (const lake of lakes) {
      const [ox, oy] = lake.rings[0][0];
      const at = (ring: [number, number][]) => ring.map(([x, y]) => new THREE.Vector2(x - ox, y - oy));
      const shape = new THREE.Shape(at(lake.rings[0]));
      shape.holes.push(...lake.rings.slice(1).map((r) => new THREE.Path(at(r))));
      const g = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, lake.level, 0);
      const mesh = new THREE.Mesh(g, this.material);
      mesh.receiveShadow = true;
      mesh.userData = { wx: ox, wy: oy };
      this.meshes.push({ mesh, lake });
    }
  }

  tick(seconds: number): void { this.time.value = seconds; }

  /** Lakes near enough to see. */
  show(x: number, y: number): void {
    for (const { mesh, lake: { box } } of this.meshes) {
      mesh.visible = Math.hypot(Math.max(box[0] - x, 0, x - box[2]), Math.max(box[1] - y, 0, y - box[3])) < 5000;
    }
  }
}
