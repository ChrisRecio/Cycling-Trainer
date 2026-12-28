import * as THREE from 'three';
import { type Add, both, FRONT, loft, REAR, tube, type V, WHEEL_R } from './shapes';

/** Mudguards, a rear rack and three bags. */
export function luggage(add: Add): void {
  const guard = (x: number, from: number, to: number) =>
    add(new THREE.CylinderGeometry(0.356, 0.356, 0.046, 40, 1, true, from + Math.PI / 2, to - from).rotateX(Math.PI / 2).translate(x,
      WHEEL_R, 0), 0x1b1d20);
  guard(REAR[0], 0.02, 3.3);
  guard(FRONT[0], 0.95, 3.55);
  const bag = (at: V, size: V, lean = 0) =>
    add(loft([[0, -size[1], 0, size[0] * 0.86, size[2] * 0.8], [0, -size[1] * 0.8, 0, size[0], size[2]],
    [0, size[1] * 0.75, 0, size[0] * 0.95, size[2]], [0, size[1], 0, size[0] * 0.85, size[2] * 0.6]], 4.5)
    .rotateZ(lean).translate(...at), 0x3d4a35);
  both((z) => {
    add(tube([-0.6, 0.716, z * 0.055], [-0.215, 0.716, z * 0.05], 0.005), 0x202327);
    add(tube([REAR[0], REAR[1] + 0.02, z * 0.075], [-0.49, 0.716, z * 0.057], 0.0045), 0x202327);
    add(tube([REAR[0], REAR[1] + 0.02, z * 0.075], [-0.36, 0.716, z * 0.057], 0.0045), 0x202327);
    bag([-0.505, 0.545, z * 0.125], [0.135, 0.165, 0.055]);
    add(new THREE.BoxGeometry(0.02, 0.3, 0.004).translate(-0.505, 0.555, z * 0.183), 0xc9b27a);
  });
  for (const x of [-0.56, -0.44, -0.32]) add(tube([x, 0.716, -0.055], [x, 0.716, 0.055], 0.004), 0x202327);
  bag([0.6, 0.845, 0], [0.07, 0.075, 0.125]);
}
