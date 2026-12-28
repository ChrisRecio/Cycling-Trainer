import { Course, type CourseFile } from '../../shared/course';
import { fromPixels, lengthOfLine, toPixels, TILE_SIZE, type Leg, type LonLat, type Place } from '../../shared/drawn';
import { dot, drawProfile, prepare } from './charts';
import { fmt, h } from './dom';

const ZOOM = { min: 2, max: 18 };
const KEEP = 400; // pictures in memory
const NEAR_START = 60; // metres; ending this close to the start makes a loop

export interface RouteMapOptions {
  /** Where to open the map. */
  at: LonLat;
  onSaved: (c: CourseFile) => Promise<void>;
  onClose: () => void;
}

/** A map to draw a route on: every click adds the way to that point. */
export class RouteMap {
  readonly el: HTMLElement;
  private readonly canvas = h('canvas', { class: 'draw-map', tabIndex: 0,
    'aria-label': 'Map. Click to add a point. Drag or use the arrow keys to move, and plus or minus to zoom.' });
  private readonly profile = h('canvas', { class: 'draw-profile' });
  private readonly figures = h('p', { role: 'status' });
  private readonly problem = h('p', { class: 'status lost', role: 'alert', hidden: true });
  private readonly found = h('div', { class: 'found' });
  private readonly name = h('input', { type: 'text', value: 'My route', maxLength: 80 });
  private readonly roads = h('input', { type: 'checkbox', checked: true });
  private readonly undo = h('button',
    { onClick: () => { this.points.pop(); if (this.legs.length) this.legs.pop(); void this.changed(); } }, 'Undo');
  private readonly home = h('button', { onClick: () => void this.add(this.points[0]) }, 'Close the loop');
  private readonly back = h('button',
    { onClick: () => { this.legs.push(this.legs.flat().reverse()); this.points.push(this.points[0]); void this.changed(); } },
    'Same way back');
  private readonly keep = h('button', { class: 'primary', onClick: () => void this.save() }, 'Save route');
  private centre: LonLat;
  private zoom = 13;
  private readonly tiles = new Map<string, HTMLImageElement | null>();
  /** The points clicked. Leg i runs from point i to point i + 1. */
  private readonly points: LonLat[] = [];
  private readonly legs: Leg[] = [];
  private busy = false;
  private asked = 0;
  private closed = false;
  private readonly watch = new ResizeObserver(() => this.draw());

  constructor(private readonly o: RouteMapOptions) {
    this.centre = o.at;
    const words = h('input', { type: 'text', placeholder: 'Town or street', 'aria-label': 'Find a place' });
    this.el = h('div', { class: 'draw-layout' },
      h('aside', { class: 'panel' },
        h('h2', {}, 'Draw a route'),
        h('p', { class: 'small' }, 'Click the map where you want to start, then click along the way.'),
        h('form', { class: 'row', onSubmit: (e: Event) => { e.preventDefault(); void this.find(words.value); } }, words,
          h('button', {}, 'Find')),
        this.found,
        h('label', { class: 'check' }, this.roads, 'Follow roads'),
        h('div', { class: 'row' }, this.undo, this.home, this.back),
        this.figures, this.problem,
        h('label', {}, 'Name', this.name),
        h('div', { class: 'row' }, this.keep, h('button', { onClick: () => o.onClose() }, 'Cancel')),
        h('p', { class: 'small' },
          'The map, the roads and the heights come over the internet, so those services see the places you look at. The heights are less exact than on the built-in routes, which were measured by laser.')),
      h('div', { class: 'draw-view' },
        h('div', { class: 'draw-frame' }, this.canvas,
          h('div', { class: 'zoom' }, h('button', { 'aria-label': 'Zoom in', onClick: () => this.zoomBy(1) }, '+'),
            h('button', { 'aria-label': 'Zoom out', onClick: () => this.zoomBy(-1) }, '−')),
          h('span', { class: 'credit' }, '© OpenStreetMap contributors')),
        this.profile));
    this.listen();
    this.watch.observe(this.canvas);
    void this.changed();
  }

  close(): void {
    this.closed = true;
    this.watch.disconnect();
    for (const t of this.tiles.values()) if (t) URL.revokeObjectURL(t.src);
    this.el.remove();
  }

  /* ---------- the map ---------- */

  private listen(): void {
    const { canvas } = this;
    let from: { x: number; y: number; moved: boolean } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      from = { x: e.offsetX, y: e.offsetY, moved: false };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!from) return;
      const [dx, dy] = [e.offsetX - from.x, e.offsetY - from.y];
      if (!from.moved && Math.hypot(dx, dy) < 5) return;
      from = { x: e.offsetX, y: e.offsetY, moved: true };
      this.move(-dx, -dy);
    });
    canvas.addEventListener('pointerup', (e) => {
      if (from && !from.moved) void this.add(this.placeAt(e.offsetX, e.offsetY));
      from = null;
    });
    canvas.addEventListener('pointercancel', () => { from = null; });
    let turned = 0;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      turned += e.deltaY;
      if (Math.abs(turned) < 80) return;
      this.zoomBy(turned < 0 ? 1 : -1, e.offsetX, e.offsetY);
      turned = 0;
    }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) this.move(step[0] * 120, step[1] * 120);
      else if (e.key === '+' || e.key === '=') this.zoomBy(1);
      else if (e.key === '-') this.zoomBy(-1);
      else if (e.key === 'Enter') void this.add(this.centre);
      else return;
      e.preventDefault();
    });
  }

  private corner(): { x: number; y: number } {
    const c = toPixels(this.centre, this.zoom);
    return { x: c.x - this.canvas.clientWidth / 2, y: c.y - this.canvas.clientHeight / 2 };
  }

  private placeAt(x: number, y: number): LonLat {
    const c = this.corner();
    return fromPixels(c.x + x, c.y + y, this.zoom);
  }

  private look(x: number, y: number, zoom: number): void {
    const size = TILE_SIZE * 2 ** zoom;
    this.centre = fromPixels(((x % size) + size) % size, Math.min(size, Math.max(0, y)), zoom);
    this.zoom = zoom;
    this.draw();
  }

  private move(dx: number, dy: number): void {
    const c = toPixels(this.centre, this.zoom);
    this.look(c.x + dx, c.y + dy, this.zoom);
  }

  /** Zoom, keeping the place at (x, y) where it is. */
  private zoomBy(by: number, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2): void {
    const zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, this.zoom + by));
    if (zoom === this.zoom) return;
    const p = toPixels(this.placeAt(x, y), zoom);
    this.look(p.x - x + this.canvas.clientWidth / 2, p.y - y + this.canvas.clientHeight / 2, zoom);
  }

  /** The picture of one square, or null until it has arrived. */
  private tile(zoom: number, x: number, y: number): HTMLImageElement | null {
    const key = `${zoom}/${x}/${y}`;
    const have = this.tiles.get(key);
    if (have !== undefined) return have;
    this.tiles.set(key, null);
    window.api.mapTile(zoom, x, y).then(async (png) => {
      const image = new Image();
      image.src = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
      await image.decode();
      if (this.closed) { URL.revokeObjectURL(image.src); return; }
      this.tiles.set(key, image);
      for (const [k, old] of this.tiles) {
        if (this.tiles.size <= KEEP) break;
        if (old) URL.revokeObjectURL(old.src);
        this.tiles.delete(k);
      }
      this.draw();
    }).catch((e: Error) => {
      this.say(e);
      setTimeout(() => this.tiles.delete(key), 5000); // ask again when it is next looked at
    });
    return null;
  }

  private draw(): void {
    const { zoom } = this;
    if (!this.canvas.clientWidth) return;
    const { g, w, h: height } = prepare(this.canvas);
    g.fillStyle = '#d5d9d6';
    g.fillRect(0, 0, w, height);
    const c = this.corner();
    const n = 2 ** zoom;
    for (let y = Math.max(0, Math.floor(c.y / TILE_SIZE)); y <= Math.min(n - 1, Math.floor((c.y + height) / TILE_SIZE)); y++) {
      for (let x = Math.floor(c.x / TILE_SIZE); x <= Math.floor((c.x + w) / TILE_SIZE); x++) {
        const t = this.tile(zoom, ((x % n) + n) % n, y);
        if (t) g.drawImage(t, Math.round(x * TILE_SIZE - c.x), Math.round(y * TILE_SIZE - c.y), TILE_SIZE, TILE_SIZE);
      }
    }
    const at = (p: LonLat) => { const q = toPixels(p, zoom); return { x: q.x - c.x, y: q.y - c.y }; };
    for (const [color, width] of [['#ffffff', 8], ['#c2321f', 4.5]] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      for (const leg of this.legs) {
        g.beginPath();
        leg.forEach((p, i) => { const q = at(p); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
        g.stroke();
      }
    }
    this.points.forEach((p, i) => dot(g, at(p), i ? 5 : 8, i ? '#c2321f' : '#ffc22e', '#ffffff'));
  }

  /* ---------- the route ---------- */

  private say(e: Error | null): void {
    this.problem.textContent = e ? e.message.replace(/^.*?Error: /, '') : '';
    this.problem.hidden = !e;
  }

  private async find(words: string): Promise<void> {
    if (!words.trim()) return;
    this.say(null);
    try {
      const places = await window.api.findPlace(words);
      const go = (p: Place) => { this.centre = p.at; this.zoom = 14; this.found.replaceChildren(); this.draw(); };
      if (places.length === 1) go(places[0]);
      else this.found.replaceChildren(...(places.length ? places.map((p) => h('button', { onClick: () => go(p) }, p.name))
        : [h('p', {}, 'Nothing was found by that name.')]));
    } catch (e) { this.say(e as Error); }
  }

  private async add(p: LonLat): Promise<void> {
    if (this.busy) return;
    const last = this.points.at(-1);
    if (!last) { this.points.push(p); void this.changed(); return; }
    this.busy = true;
    this.say(null);
    this.buttons();
    try {
      const leg = this.roads.checked ? await window.api.mapRoute(last, p) : [last, p];
      if (!this.legs.length) this.points[0] = leg[0]; // on the road, not beside it
      this.legs.push(leg);
      this.points.push(leg.at(-1)!);
    } catch (e) { this.say(e as Error); }
    this.busy = false;
    void this.changed();
  }

  private buttons(): void {
    const { points, legs, busy } = this;
    const looped = points.length > 2 && lengthOfLine([points[0], points.at(-1)!]) < NEAR_START;
    this.undo.disabled = busy || !points.length;
    this.home.disabled = this.back.disabled = busy || !legs.length || looped;
    this.keep.disabled = busy || lengthOfLine(legs.flat()) < 500;
  }

  /** Something was added or taken away: draw it, then look up the hills. */
  private async changed(): Promise<void> {
    this.buttons();
    this.draw();
    const length = lengthOfLine(this.legs.flat());
    const mine = ++this.asked;
    this.profile.hidden = true;
    const looped = this.legs.length > 0 && lengthOfLine([this.points[0], this.points.at(-1)!]) < NEAR_START;
    const text = `${fmt.distU(length)}${looped ? ', a loop you can ride for several laps' : ''}`;
    this.figures.textContent = !this.points.length ? '' : length < 500 ? 'Click where the route goes next.' : text;
    if (length < 500) return;
    try {
      const course = new Course(await window.api.drawCourse(this.legs, '', false));
      if (mine !== this.asked || this.closed) return;
      this.figures.textContent = `${text}, ${fmt.height(course.gainPerLap)} of climbing`;
      this.profile.hidden = false;
      drawProfile(this.profile, course, 0, course.lapLength);
      this.draw();
    } catch (e) { if (mine === this.asked) this.say(e as Error); }
  }

  private async save(): Promise<void> {
    this.busy = true;
    this.buttons();
    try { await this.o.onSaved(await window.api.drawCourse(this.legs, this.name.value, true)); } catch (e) { this.say(e as Error); }
    this.busy = false;
    this.buttons();
  }
}
