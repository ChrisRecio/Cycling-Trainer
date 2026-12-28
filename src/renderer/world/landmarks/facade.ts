import * as THREE from 'three';
import { snowcapped } from '../season';

/** Tall things stand above the thickest haze and stay in sight for longer. */
export function tall<M extends THREE.Material>(m: M): M {
  m.defines = { ...m.defines, CLEAR_AIR: '0.6' };
  return m;
}

/** Painted walls with rows of windows, worked out from the size of the wall. */
export function facade(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  m.defines = { ...m.defines, USE_UV: '' };
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float panes; varying float vPanes;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPanes = panes;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPanes; float pane;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 bay = vUv / vec2(3.1, 3.6);
        vec2 soft = fwidth(bay) + 0.001;
        float close = 1.0 - smoothstep(0.15, 0.6, max(soft.x, soft.y));
        vec2 in_ = abs(fract(bay) - 0.5);
        vec2 edge = 1.0 - smoothstep(vec2(0.36, 0.31) - soft, vec2(0.36, 0.31) + soft, in_);
        // Far off, single windows melt into an even tone.
        pane = mix(edge.x * edge.y, 0.45, smoothstep(0.4, 1.1, max(soft.x, soft.y))) * max(0.0, vPanes);
        float who = fract(sin(dot(floor(bay), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.94 + 0.06 * who), vec3(0.05, 0.065, 0.08) * (0.6 + 0.9 * who), pane);
        if (vPanes < -0.5) {
          // Courses of rough stones, each its own shade, with a low window here and there.
          vec2 at = vec2(vUv.x / 0.95, vUv.y / 0.46);
          at.x += 0.5 * mod(floor(at.y), 2.0) + 0.3 * fract(sin(floor(at.y) * 91.7) * 437.5);
          float shade = fract(sin(dot(floor(at), vec2(12.9898, 78.233))) * 43758.5453);
          vec2 gap = abs(fract(at) - 0.5);
          float joint = smoothstep(0.44, 0.49, max(gap.x + 0.02, gap.y));
          diffuseColor.rgb *= mix(1.0, (0.6 + 0.75 * shade) * (1.0 - 0.5 * joint), close);
          float hole = step(abs(fract(vUv.x / 5.2) - 0.5), 0.1) * step(abs(fract(vUv.y / 4.4) - 0.5), 0.17);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.035, 0.04), hole);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.14, pane);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.55 * pane;');
  };
  m.customProgramCacheKey = () => 'facade';
  return tall(snowcapped(m, 0.95));
}
