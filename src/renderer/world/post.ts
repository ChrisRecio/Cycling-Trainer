import * as THREE from 'three';
import { BLUR, develop, GROW, SHRINK, surroundings } from './postShaders';
import { light } from './sky';
import { prepareShaders } from './warm';

/** The camera: contact shadows, sunbeams, a little glow, film-like tones. Drawn over the finished scene. */

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) =>
  new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false });

const LEVELS = 5;

export class Post {
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly ao: THREE.WebGLRenderTarget[];
  private readonly glow: THREE.WebGLRenderTarget[] = [];
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly stage = new THREE.Scene();
  private readonly eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly beams: boolean;
  private readonly aoPass;
  private readonly blurPass;
  private readonly downPass;
  private readonly upPass;
  private readonly finish;

  constructor(private readonly renderer: THREE.WebGLRenderer, samples: number, private readonly contact: boolean, exposure: number) {
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples });
    this.scene.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.ao = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    for (let i = 0; i < LEVELS; i++) this.glow.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    const depth = { value: this.scene.depthTexture };
    const projection = { value: new THREE.Matrix4() };
    const inverse = { value: new THREE.Matrix4() };
    const size = { value: new THREE.Vector2() };
    this.beams = light.beams > 0;
    this.aoPass = pass({ depth, projection, inverse, size, sunMap: { value: null }, toSun: { value: new THREE.Matrix4() } }, surroundings(this.beams));
    this.blurPass = pass({ map: { value: null }, along: { value: new THREE.Vector2() } }, BLUR);
    this.downPass = pass({ map: { value: null }, texel: { value: new THREE.Vector2() }, first: { value: 0 } }, SHRINK);
    this.upPass = pass({ map: { value: null }, texel: { value: new THREE.Vector2() } }, GROW);
    this.upPass.blending = THREE.AdditiveBlending;
    this.upPass.transparent = true;
    this.finish = pass({
      map: { value: this.scene.texture }, ao: { value: this.ao[0].texture }, glow: { value: this.glow[0].texture },
      contact: { value: contact ? 1 : 0 }, exposure: { value: exposure }, corner: { value: new THREE.Matrix4() },
    }, develop(this.beams));
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  /** Looks per pixel that smooth the edges. */
  smooth(samples: number): void {
    if (samples === this.scene.samples) return;
    this.scene.samples = samples;
    this.scene.dispose(); // made again with the next frame
  }

  resize(): void {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.scene.setSize(s.x, s.y);
    const half = [Math.max(1, s.x >> 1), Math.max(1, s.y >> 1)] as const;
    for (const t of this.ao) t.setSize(...half);
    this.aoPass.uniforms.size.value.set(...half);
    this.glow.forEach((t, i) => t.setSize(Math.max(1, s.x >> (i + 1)), Math.max(1, s.y >> (i + 1))));
  }

  private draw(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.stage, this.eye);
  }

  /** Has the shaders made for the scene and for what is done to its picture. Dispose of what it returns after a frame is drawn. */
  prepare(scene: THREE.Scene, camera: THREE.PerspectiveCamera): THREE.Material[] {
    const { renderer: r } = this;
    r.setRenderTarget(this.scene);
    const made = prepareShaders(r, scene, camera);
    const passes: [THREE.ShaderMaterial, THREE.WebGLRenderTarget | null][] = [[this.downPass, this.glow[0]], [this.upPass, this.glow[0]],
      [this.finish, null]];
    if (this.contact) passes.push([this.aoPass, this.ao[0]], [this.blurPass, this.ao[1]]);
    for (const [m, to] of passes) {
      this.quad.material = m;
      r.setRenderTarget(to);
      r.compile(this.stage, this.eye);
    }
    r.setRenderTarget(null);
    return made;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight): { triangles: number; calls: number } {
    const { renderer: r } = this;
    r.setRenderTarget(this.scene);
    r.clear();
    r.render(scene, camera);
    const drawn = { triangles: r.info.render.triangles, calls: r.info.render.calls };
    const auto = r.autoClear;
    r.autoClear = false;
    if (this.contact) {
      this.aoPass.uniforms.projection.value.copy(camera.projectionMatrix);
      this.aoPass.uniforms.inverse.value.copy(camera.projectionMatrixInverse);
      if (this.beams) {
        this.aoPass.uniforms.sunMap.value = sun.shadow.map!.depthTexture;
        this.aoPass.uniforms.toSun.value.multiplyMatrices(sun.shadow.matrix, camera.matrixWorld);
        this.finish.uniforms.corner.value.copy(camera.matrixWorld).setPosition(0, 0, 0).multiply(camera.projectionMatrixInverse);
      }
      this.draw(this.aoPass, this.ao[0]);
      const { map, along } = this.blurPass.uniforms;
      map.value = this.ao[0].texture;
      along.value.set(1 / this.ao[0].width, 0);
      this.draw(this.blurPass, this.ao[1]);
      map.value = this.ao[1].texture;
      along.value.set(0, 1 / this.ao[0].height);
      this.draw(this.blurPass, this.ao[0]);
    }
    let from: THREE.WebGLRenderTarget = this.scene;
    this.glow.forEach((t, i) => {
      const u = this.downPass.uniforms;
      u.map.value = from.texture;
      u.texel.value.set(1 / from.width, 1 / from.height);
      u.first.value = i ? 0 : 1;
      this.draw(this.downPass, t);
      from = t;
    });
    for (let i = LEVELS - 1; i > 0; i--) {
      this.upPass.uniforms.map.value = this.glow[i].texture;
      this.upPass.uniforms.texel.value.set(1 / this.glow[i].width, 1 / this.glow[i].height);
      this.draw(this.upPass, this.glow[i - 1]);
    }
    this.draw(this.finish, null);
    r.autoClear = auto;
    return drawn;
  }

  dispose(): void {
    this.scene.depthTexture?.dispose();
    for (const t of [this.scene, ...this.ao, ...this.glow]) t.dispose();
    for (const m of [this.aoPass, this.blurPass, this.downPass, this.upPass, this.finish]) m.dispose();
  }
}
