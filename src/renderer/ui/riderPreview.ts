import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Settings } from '../../shared/api';
import { Cyclist, loadRiders } from '../world/cyclist';
import { ownLook } from '../world/riders';
import { h } from './dom';

/** Your rider and bike as they look in the ride. Drag to turn them. Draws only when something changes. */
export class RiderPreview {
  readonly el = h('div', { class: 'rider-preview', role: 'img', 'aria-label': 'Your rider and bike. Drag to turn them.' });
  private renderer: THREE.WebGLRenderer | null = null;
  private environment: THREE.WebGLRenderTarget | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(26, 1, 0.1, 30);
  private rider: Cyclist | null = null;
  private turn = 2.5; // seen from behind and to the side, as in the ride
  private drawing = false;
  private readonly resize = new ResizeObserver(() => this.draw());

  constructor() {
    const sun = new THREE.DirectionalLight(0xfff0dd, 2.6);
    sun.position.set(2, 5, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.normalBias = 0.006;
    Object.assign(sun.shadow.camera, { left: -1.6, right: 1.6, top: 2, bottom: -1.2 });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.45 }));
    floor.receiveShadow = true;
    this.scene.add(sun, floor);
    this.el.addEventListener('pointerdown', (e) => this.el.setPointerCapture(e.pointerId));
    this.el.addEventListener('pointermove', (e) => {
      if (!this.el.hasPointerCapture(e.pointerId)) return;
      this.turn -= e.movementX * 0.01;
      this.draw();
    });
  }

  async show(s: Settings): Promise<void> {
    const assets = await loadRiders();
    if (this.rider) {
      this.scene.remove(this.rider.group);
      this.rider.dispose();
    }
    this.rider = new Cyclist(assets, { ...ownLook(s), shadows: true }, 0.6);
    this.scene.add(this.rider.group);
    this.resize.observe(this.el);
    this.draw();
  }

  /** Several changes at once make one picture. */
  private draw(): void {
    if (this.drawing) return;
    this.drawing = true;
    setTimeout(() => { this.drawing = false; this.drawNow(); });
  }

  private drawNow(): void {
    const w = this.el.clientWidth;
    const tall = this.el.clientHeight;
    if (!w || !tall || !this.rider) return;
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.shadowMap.enabled = true;
      const room = new THREE.PMREMGenerator(this.renderer);
      this.environment = room.fromScene(new RoomEnvironment(), 0.04);
      room.dispose();
      this.scene.environment = this.environment.texture;
      this.scene.environmentIntensity = 0.6;
      this.el.append(this.renderer.domElement);
    }
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setSize(w, tall);
    this.camera.aspect = w / tall;
    const away = Math.max(4.6, 4.3 / this.camera.aspect); // the whole bike fits, however narrow
    this.camera.position.set(Math.cos(this.turn) * away, 1.55, Math.sin(this.turn) * away);
    this.camera.lookAt(0.05, 0.83, 0);
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }

  /** Gives the graphics card its memory back. It can be shown again. */
  close(): void {
    this.resize.disconnect();
    this.rider?.dispose();
    if (this.rider) this.scene.remove(this.rider.group);
    this.rider = null;
    if (!this.renderer) return;
    this.environment?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.renderer = null;
  }
}
