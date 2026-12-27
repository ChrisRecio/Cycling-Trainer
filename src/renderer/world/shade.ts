import * as THREE from 'three';

/** Riders and everything else that moves are on this layer alone, so their shadows can be drawn by themselves. */
export const MOVING = 2;
const ANY = 4; // never used by a thing. The renderer takes a shadow camera's own layers only when more than the first is on.

/**
 * The sun's shadows. Trees, houses and signs stand still, and theirs are most of the work, so those are drawn once and kept
 * until `stale` is called. Each frame starts from a copy of them and adds the riders.
 */
export class Shade {
  private readonly own: THREE.WebGLShadowMap['render'];
  private readonly clear: THREE.WebGLRenderer['clear'];
  private kept: THREE.WebGLRenderTarget | null = null;
  private old = true;
  private copying = false;
  /** How often the still things were drawn, for the automated checks. */
  drawn = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly sun: THREE.DirectionalLight) {
    const { shadowMap } = renderer;
    this.own = shadowMap.render;
    this.clear = renderer.clear;
    shadowMap.render = (lights, scene, camera) => this.render(lights, scene, camera);
    // The renderer empties the shadow picture just before it draws into it, and this is the moment to put the copy there instead.
    renderer.clear = (...what) => { if (this.copying) this.copy(); else this.clear.apply(renderer, what); };
  }

  /** The still things or the sun's place among them changed. */
  stale(): void { this.old = true; }

  /** Throws the pictures away. They are made again with the next frame. */
  reset(): void {
    const { shadow } = this.sun;
    for (const map of [this.kept, shadow.map]) {
      map?.depthTexture?.dispose();
      map?.dispose();
    }
    this.kept = shadow.map = null;
    this.old = true;
  }

  private render(...what: Parameters<THREE.WebGLShadowMap['render']>): void {
    const { shadowMap, state } = this.renderer;
    const { shadow } = this.sun;
    if (!shadowMap.autoUpdate || !what[0].length) return;
    const { color } = state.buffers;
    color.setMask(false); // only the depth is ever read
    color.setLocked(true);
    if (this.old || !this.kept) {
      const live = shadow.map;
      shadow.map = this.kept;
      shadow.camera.layers.set(0);
      shadow.camera.layers.enable(ANY);
      this.own.apply(shadowMap, what);
      this.kept = shadow.map as THREE.WebGLRenderTarget | null;
      shadow.map = live;
      this.old = false;
      this.drawn++;
    }
    shadow.camera.layers.set(MOVING);
    this.copying = true;
    this.own.apply(shadowMap, what);
    this.copying = false;
    color.setLocked(false);
    color.setMask(true);
  }

  private copy(): void {
    const { renderer: r } = this;
    const gl = r.getContext() as WebGL2RenderingContext;
    const from = r.properties.get(this.kept!) as { __webglFramebuffer: WebGLFramebuffer };
    const to = r.properties.get(this.sun.shadow.map!) as { __webglFramebuffer: WebGLFramebuffer };
    const { width: w, height: h } = this.kept!;
    r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, from.__webglFramebuffer);
    r.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.__webglFramebuffer);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }

  dispose(): void { this.reset(); }
}
