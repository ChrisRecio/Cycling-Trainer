import * as THREE from 'three';
import { leafColour, snowcapped } from './season';
import { ORDER } from './sky';
import { bare, BLEND, DITHER, type ForestAssets, glow, MIDDLE, type Model, type Tree } from './treeModels';

const VIEWS = 8; // sides that each tree is pictured from
const CELL = 256; // pixels each way of one picture

/** Far trees are flat pictures of the models, turned to the camera. */
export class TreePictures {
  readonly material: THREE.MeshStandardMaterial;
  private readonly quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  private readonly targets: THREE.WebGLRenderTarget[] = [];

  constructor(private readonly a: Pick<ForestAssets, 'models' | 'leaves' | 'bark'>, renderer: THREE.WebGLRenderer) {
    this.material = this.makeMaterial(renderer);
  }

  /** Photographs every kind of tree from eight sides, once, on the rider's own graphics card. */
  private photograph(renderer: THREE.WebGLRenderer): { color: THREE.Texture; normal: THREE.Texture } {
    const rows = this.a.models.length;
    const target = () => {
      const t = new THREE.WebGLRenderTarget(CELL * VIEWS, CELL * rows,
        { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
      this.targets.push(t);
      return t;
    };
    const color = target();
    const normal = target();
    const used: THREE.Material[] = [];
    const scene = new THREE.Scene();
    const holder = new THREE.Group();
    scene.add(holder);
    const before = { target: renderer.getRenderTarget(), auto: renderer.autoClear, color: renderer.getClearColor(new THREE.Color()),
      alpha: renderer.getClearAlpha() };
    renderer.autoClear = false;
    for (const mode of ['color', 'normal'] as const) {
      const t = mode === 'color' ? color : normal;
      renderer.setRenderTarget(t);
      renderer.setClearColor(mode === 'color' ? new THREE.Color().setRGB(0.27, 0.33, 0.17, THREE.LinearSRGBColorSpace)
        : new THREE.Color().setRGB(0.5, 0.5, 0.6, THREE.LinearSRGBColorSpace), 0);
      renderer.clear();
      this.a.models.forEach((m, row) => {
        const mats = [shoot(this.a.bark[m.bark], mode, true), shoot(this.a.leaves, mode, false)];
        used.push(...mats);
        holder.clear();
        holder.add(new THREE.Mesh(m.wood.near, mats[0]));
        if (!bare(m)) holder.add(new THREE.Mesh(m.leaves.near, mats[1]));
        this.goRound(renderer, scene, t, m, row);
      });
    }
    for (const x of used) x.dispose(); // not before, because the last one takes its shader with it
    renderer.setRenderTarget(before.target);
    renderer.autoClear = before.auto;
    renderer.setClearColor(before.color, before.alpha);
    return { color: color.texture, normal: normal.texture };
  }

  /** One picture of a tree from each side, in a row. */
  private goRound(renderer: THREE.WebGLRenderer, scene: THREE.Scene, t: THREE.WebGLRenderTarget, m: Model, row: number): void {
    const r = m.radius;
    const cam = new THREE.OrthographicCamera(-r, r, m.height * 1.02, 0, 0.1, 200);
    for (let v = 0; v < VIEWS; v++) {
      const a = (v / VIEWS) * Math.PI * 2;
      cam.position.set(Math.sin(a) * 60, 0, Math.cos(a) * 60);
      cam.lookAt(0, 0, 0);
      t.viewport.set(v * CELL, row * CELL, CELL, CELL);
      t.scissor.set(v * CELL, row * CELL, CELL, CELL);
      t.scissorTest = true;
      renderer.setRenderTarget(t);
      renderer.render(scene, cam);
    }
  }

  private makeMaterial(renderer: THREE.WebGLRenderer): THREE.MeshStandardMaterial {
    const rows = this.a.models.length;
    const { color, normal } = this.photograph(renderer);
    const m = new THREE.MeshStandardMaterial({ alphaTest: 0.45, alphaToCoverage: true, roughness: 0.85, side: THREE.DoubleSide });
    m.defines = { ...m.defines, USE_UV: '' };
    m.onBeforeCompile = (s) => {
      s.uniforms.tColor = { value: color };
      s.uniforms.tNormal = { value: normal };
      standUp(s, rows);
      paintPicture(s, rows);
    };
    m.customProgramCacheKey = () => 'picture';
    return snowcapped(m, 0.62, 0.12);
  }

  /** Pictures for all the trees of one tile. */
  mesh(trees: Tree[], ox: number, oy: number, tile: number): THREE.Mesh | null {
    const list = trees.filter((t) => this.a.models[t.kind].group !== 'bush');
    if (!list.length) return null;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', this.quad.attributes.position);
    g.setAttribute('normal', this.quad.attributes.normal);
    g.setAttribute('uv', this.quad.attributes.uv);
    g.setIndex(this.quad.index);
    const spot = new Float32Array(list.length * 4);
    const form = new Float32Array(list.length * 3);
    const hue = new Float32Array(list.length * 4);
    const c = new THREE.Color();
    let lo = Infinity;
    let hi = -Infinity;
    list.forEach((t, i) => {
      const m = this.a.models[t.kind];
      spot.set([t.x - ox, t.z, -(t.y - oy), t.turn], i * 4);
      form.set([m.radius * 2 * t.scale, m.height * 1.02 * t.scale * t.tall, t.kind], i * 3);
      const own = bare(m) ? (c.setRGB(1, 1, 1), false) : leafColour(m.group !== 'conifer', t.tint, t.seed, c);
      hue.set([c.r, c.g, c.b, own ? 1 : 0], i * 4);
      lo = Math.min(lo, t.z);
      hi = Math.max(hi, t.z + 30);
    });
    g.setAttribute('spot', new THREE.InstancedBufferAttribute(spot, 4));
    g.setAttribute('form', new THREE.InstancedBufferAttribute(form, 3));
    g.setAttribute('hue', new THREE.InstancedBufferAttribute(hue, 4));
    g.instanceCount = list.length;
    const mid = new THREE.Vector3(tile / 2, (lo + hi) / 2, -tile / 2);
    g.boundingSphere = new THREE.Sphere(mid, Math.hypot(tile * 0.75, (hi - lo) / 2));
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = false;
    mesh.renderOrder = ORDER.pictures;
    return mesh;
  }

  dispose(): void { for (const t of this.targets) t.dispose(); }
}

/** Draws a tree plainly, for its picture: its colours, or which way it faces and how much light its leaves get. */
const shoot = (map: THREE.Texture, mode: 'color' | 'normal', wood: boolean) => new THREE.ShaderMaterial({
  side: THREE.DoubleSide, uniforms: { map: { value: map } },
  vertexShader: `attribute float shade; varying vec2 vUv; varying vec3 vN; varying float vS;
    void main() { vUv = uv; vN = normal; vS = ${wood ? '0.55' : 'shade'};
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec3 vN; varying float vS;
    void main() {
      vec4 c = texture2D(map, vUv);
      ${wood ? '' : 'if (c.a < 0.35) discard;'}
      gl_FragColor = ${mode === 'color' ? 'vec4(sqrt(c.rgb), 1.0)' : 'vec4(normalize(vN).xz * 0.5 + 0.5, vS, 1.0)'};
    }`,
});

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** Turns each picture to the camera and picks the side it was taken from. */
function standUp(s: Shader, rows: number): void {
  s.vertexShader = s.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 spot; attribute vec3 form; attribute vec4 hue; varying vec2 vCell; varying float vTurn; varying float vAway;
      varying vec4 vHue;`)
    .replace('#include <begin_vertex>', `
      // spot: foot of the tree and its turn. form: width, height, row. hue: leaf colour, and whether it replaces the picture's own.
      vec3 stand = (modelMatrix * vec4(spot.xyz, 1.0)).xyz;
      vec2 to = cameraPosition.xz - stand.xz;
      vAway = length(to);
      vHue = hue;
      to /= max(vAway, 0.001);
      vec3 transformed = spot.xyz + vec3(to.y, 0.0, -to.x) * position.x * form.x + vec3(0.0, position.y * form.y, 0.0);
      if (vAway < ${(MIDDLE - BLEND).toFixed(1)}) transformed = vec3(0.0, -1e5, 0.0);
      float seen = atan(to.x, to.y) - spot.w;
      float view = seen / 6.2831853 * ${VIEWS.toFixed(1)};
      vTurn = seen;
      float jitter = fract(sin(dot(spot.xz, vec2(12.9898, 78.233))) * 43758.5453);
      float column = mod(floor(view + 0.5), ${VIEWS.toFixed(1)});
      vTurn = spot.w;
      vCell = vec2((column + 0.008 + (position.x + 0.5) * 0.984) / ${VIEWS.toFixed(1)},
        (form.z + 0.004 + position.y * 0.985) / ${rows.toFixed(1)});`);
}

/** Lights a picture like the tree it was taken of. */
function paintPicture(s: Shader, rows: number): void {
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>',
      '#include <common>\nuniform sampler2D tColor, tNormal; varying vec2 vCell; varying float vTurn; varying float vAway; varying vec4 vHue; float leafLight;')
    .replace('#include <clipping_planes_fragment>', `${DITHER}
      if (dither >= smoothstep(${(MIDDLE - BLEND).toFixed(1)}, ${MIDDLE.toFixed(1)}, vAway)) discard;`)
    .replace('#include <map_fragment>', `
      vec4 shot = texture2D(tColor, vCell);
      vec4 form = texture2D(tNormal, vCell);
      leafLight = form.b;
      diffuseColor = vec4(shot.rgb * shot.rgb * 0.8, shot.a);
      diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.8 * (1.0 - vHue.w)) * vHue.rgb;
      vec2 texel = fwidth(vCell) * vec2(${(CELL * VIEWS).toFixed(1)}, ${(CELL * rows).toFixed(1)});
      diffuseColor.a *= 1.0 + 0.3 * max(0.0, log2(max(texel.x, texel.y)));`)
    .replace('#include <normal_fragment_begin>', `
      vec2 flat_ = form.rg * 2.0 - 1.0;
      float cs = cos(vTurn), sn = sin(vTurn);
      vec3 world = vec3(flat_.x * cs + flat_.y * sn, sqrt(max(0.0, 1.0 - dot(flat_, flat_))), -flat_.x * sn + flat_.y * cs);
      vec3 normal = normalize((viewMatrix * vec4(world, 0.0)).xyz); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;`)
    .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= 0.25 + 0.75 * leafLight; reflectedLight.indirectSpecular *= 0.2 * leafLight;
      reflectedLight.directDiffuse *= 0.35 + 0.65 * leafLight; reflectedLight.directSpecular *= 0.3;`)
    .replace('#include <opaque_fragment>', `${glow(0.4)}\n#include <opaque_fragment>`);
}
