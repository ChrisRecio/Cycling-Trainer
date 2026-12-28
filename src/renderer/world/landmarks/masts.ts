import { RED, WHITE } from './paints';
import { Site, v } from './site';

export function masts(site: Site, list: [lon: number, lat: number, tall: number][]): void {
  for (const [lon, lat, tall] of list) {
    const p = site.at(lon, lat);
    if (!site.near(p)) continue;
    const h = site.height(p);
    const wide = Math.max(0.8, tall * 0.022);
    site.place(p, 11000, ({ solid }) => {
      // Three legs with braces between them, in bands of red and white as pilots see them.
      const leg = (k: number, up: number) => {
        const r = wide * (1 - 0.7 * (up / tall));
        return v(Math.cos(k * 2.094) * r, h + up, Math.sin(k * 2.094) * r);
      };
      const bays = Math.min(28, Math.ceil(tall / 6));
      for (let b = 0; b < bays; b++) {
        const [low, high] = [(b / bays) * tall - (b ? 0 : 3), ((b + 1) / bays) * tall];
        const colour = Math.floor((b / bays) * 7) % 2 ? WHITE : RED;
        for (let k = 0; k < 3; k++) {
          solid.beam(leg(k, low), leg(k, high), wide * 0.16, colour);
          solid.beam(leg(k, low), leg(k + 1, high), wide * 0.09, colour);
        }
      }
    });
    site.ground.clear(p, 12);
  }
}
