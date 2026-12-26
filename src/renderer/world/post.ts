import * as THREE from 'three';

/** The camera: contact shadows, a little glow, film-like tones. Drawn over the finished scene. */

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
  private readonly aoPass;
  private readonly blurPass;
  private readonly downPass;
  private readonly upPass;
  private readonly finish;

  constructor(private readonly renderer: THREE.WebGLRenderer, samples: number, private readonly contact: boolean, exposure: number) {
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples });
    this.scene.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.ao = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }));
    for (let i = 0; i < LEVELS; i++) this.glow.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    const depth = { value: this.scene.depthTexture };
    const projection = { value: new THREE.Matrix4() };
    const inverse = { value: new THREE.Matrix4() };
    const size = { value: new THREE.Vector2() };
    this.aoPass = pass({ depth, projection, inverse, size }, `
      uniform sampler2D depth; uniform mat4 projection, inverse; uniform vec2 size; varying vec2 vUv;
      vec3 at(vec2 uv) { vec4 p = inverse * vec4(vec3(uv, texture2D(depth, uv).r) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
      void main() {
        vec3 p = at(vUv);
        if (p.z < -160.0) { gl_FragColor = vec4(1.0); return; }
        vec2 e = 1.0 / size;
        vec3 r = at(vUv + vec2(e.x, 0.0)), l = at(vUv - vec2(e.x, 0.0)), u = at(vUv + vec2(0.0, e.y)), d = at(vUv - vec2(0.0, e.y));
        vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
        vec3 dy = abs(u.z - p.z) < abs(p.z - d.z) ? u - p : p - d;
        vec3 n = normalize(cross(dx, dy));
        float reach = 0.55 + 0.02 * -p.z;
        float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
        float dark = 0.0;
        for (int i = 0; i < 12; i++) {
          float k = (float(i) + 0.5) / 12.0;
          float a = turn + float(i) * 2.39996;
          vec2 off = vec2(cos(a), sin(a)) * sqrt(k) * reach * projection[1][1] / -p.z * 0.5 * vec2(size.y / size.x, 1.0);
          vec3 v = at(vUv + off) - p;
          float len2 = dot(v, v);
          dark += max(0.0, dot(v, n) / sqrt(len2 + 1e-4) - 0.12) * smoothstep(reach * reach * 2.2, 0.0, len2);
        }
        float light = pow(max(0.0, 1.0 - dark / 12.0 * 2.6), 1.4);
        gl_FragColor = vec4(mix(light, 1.0, smoothstep(90.0, 160.0, -p.z)), clamp(-p.z / 160.0, 0.0, 1.0), 0.0, 1.0);
      }`);
    this.blurPass = pass({ map: { value: null }, along: { value: new THREE.Vector2() } }, `
      uniform sampler2D map; uniform vec2 along; varying vec2 vUv;
      void main() {
        vec2 c = texture2D(map, vUv).rg; float sum = c.r * 2.0, w = 2.0;
        for (int i = 1; i < 4; i++) for (float s = -1.0; s < 2.0; s += 2.0) {
          vec2 t = texture2D(map, vUv + along * float(i) * s).rg;
          float k = exp(-abs(t.g - c.g) * 160.0 / (0.25 + c.g * 12.0));
          sum += t.r * k; w += k;
        }
        gl_FragColor = vec4(sum / w, c.g, 0.0, 1.0);
      }`);
    this.downPass = pass({ map: { value: null }, texel: { value: new THREE.Vector2() }, first: { value: 0 } }, `
      uniform sampler2D map; uniform vec2 texel; uniform float first; varying vec2 vUv;
      vec3 tap(vec2 o) { vec3 c = min(texture2D(map, vUv + o * texel).rgb, vec3(30.0)); return first > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25) : c; }
      void main() {
        vec3 c = tap(vec2(0.0)) * 0.25 + (tap(vec2(1.0, 1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, -1.0))) * 0.1875;
        if (first > 0.5) { float b = max(c.r, max(c.g, c.b)); c *= smoothstep(0.9, 2.6, b); }
        gl_FragColor = vec4(c, 1.0);
      }`);
    this.upPass = pass({ map: { value: null }, texel: { value: new THREE.Vector2() } }, `
      uniform sampler2D map; uniform vec2 texel; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(map, vUv).rgb * 0.25;
        for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? 1.0 : -1.0, i % 2 == 0 ? 1.0 : -1.0) * texel; c += texture2D(map, vUv + o).rgb * 0.1875; }
        gl_FragColor = vec4(c, 1.0);
      }`);
    this.upPass.blending = THREE.AdditiveBlending;
    this.upPass.transparent = true;
    this.finish = pass({ map: { value: this.scene.texture }, ao: { value: this.ao[0].texture }, glow: { value: this.glow[0].texture }, contact: { value: contact ? 1 : 0 }, exposure: { value: exposure } }, `
      uniform sampler2D map, ao, glow; uniform float contact, exposure; varying vec2 vUv;
      // Stephen Hill's fit of the ACES film response.
      vec3 film(vec3 c) {
        c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
        c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
        return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
      }
      void main() {
        vec3 c = texture2D(map, vUv).rgb;
        float shade = mix(1.0, texture2D(ao, vUv).r, contact);
        float lum = dot(c, vec3(0.3, 0.59, 0.11));
        c *= mix(shade, 1.0, smoothstep(0.5, 1.6, lum) * 0.6); // sunlit surfaces lose less
        c += texture2D(glow, vUv).rgb * 0.045;
        c = film(c * exposure * 1.55);
        float g = dot(c, vec3(0.3, 0.59, 0.11));
        c = mix(vec3(g), c, 1.06);
        vec2 q = vUv - 0.5;
        c *= 1.0 - dot(q, q) * 0.28;
        c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
        c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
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

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): { triangles: number; calls: number } {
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
