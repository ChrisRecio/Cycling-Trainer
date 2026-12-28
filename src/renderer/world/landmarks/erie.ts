import { paint, type Point } from '../solid';
import { lighthouse } from './lighthouse';
import { BLACK, SLATE, WHITE } from './paints';
import { Site, v } from './site';

export function erie(site: Site): void {
  const house = site.at(-80.11526, 42.16565);
  if (!site.near(house)) return;
  lighthouse(site, -80.1152627, 42.1657351, { tall: 17.5, wide: 4.2, top: 4, sides: 4, colour: WHITE, turn: 0.17 });
  lighthouse(site, -80.0710424, 42.1561641, { tall: 9, wide: 5, top: 2.6, sides: 4, colour: WHITE, band: BLACK });
  lighthouse(site, -80.0622339, 42.1439142, { tall: 13, wide: 6, top: 4, sides: 16, colour: paint(0.44, 0.38, 0.3) });
  site.place(house, 4000, ({ walls }) => {
    const h = site.height(house);
    walls.prism(([[-6, -10], [6, -10], [6, 1], [-6, 1]] as Point[]), h - 3, h + 6.4, paint(0.36, 0.12, 0.07),
      { panes: 0.42, roof: SLATE, rise: 3.6, run: 5.4 });
  });
  site.ground.clear(house, 16);
  const bay = site.at(-80.0914342, 42.1387496);
  site.place(bay, 9000, ({ solid }) => {
    const spot = site.ground.sample(...bay);
    const h = spot.lake ? spot.lake.level + 1.5 : spot.height;
    for (let k = 0; k < 4; k++) solid.beam(v(Math.cos(k * 1.571) * 4.5, h - 5, Math.sin(k * 1.571) * 4.5),
      v(Math.cos(k * 1.571) * 3.6, h + 50, Math.sin(k * 1.571) * 3.6), 1.1, WHITE);
    for (const [up, r] of [[14, 6.5], [38, 7.5], [47, 6]]) solid.turned(0, 0, h + up, [[0, 0], [r, 0.4], [r, 1.8], [0, 1.8]], WHITE, 8);
    solid.turned(0, 0, h + 49, [[5, 0], [3, 3.5], [0, 8]], paint(0.08, 0.2, 0.28), 8);
  });
}
