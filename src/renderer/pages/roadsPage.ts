import { leaderboards } from '../../shared/rides';
import { Roads } from '../../shared/roads';
import { findSegments } from '../../shared/segments';
import { dot, drawNetwork } from '../ui/charts';
import { h, selectField } from '../ui/dom';
import type { App } from './app';
import { roadsText } from './courseList';
import { profileCard, quickStart } from './quickStart';
import { companyFields, goRow, paceInUse, seasonField, seasonInUse, segmentList, weatherField } from './rideOptions';
import type { RideParts } from './rideParts';

const COMPASS = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];
const compass = (angle: number) => COMPASS[(Math.round(angle / (Math.PI / 4)) + 8) % 8];

/** The roads with a dot and a name for each start. A click near a dot chooses it. */
function startMap(app: App, c: Roads, startAt: (i: number) => void): HTMLElement {
  const { starts } = c.file.network!;
  const map = h('canvas', { class: 'course-map', title: 'Click a gold dot to start there' });
  let project: ReturnType<typeof drawNetwork> | null = null;
  const place = (j: number) => { const p = c.junction(j); return project!(p.x, p.y); };
  app.whenShown(() => {
    project = drawNetwork(map, c, '#e9efe4');
    const g = map.getContext('2d')!;
    starts.forEach((s, i) => {
      const on = i === app.choice.place;
      dot(g, place(s.junction), on ? 8 : 5, on ? '#ffffff' : '#ffc22e');
    });
    g.font = '600 13px "Segoe UI", sans-serif';
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#1f4a3d'; // the map's own green, so names stand clear of the roads
    g.lineWidth = 5;
    g.lineJoin = 'round';
    for (const s of starts) {
      const p = place(s.junction);
      g.strokeText(s.name, p.x + 11, p.y + 4);
      g.fillText(s.name, p.x + 11, p.y + 4);
    }
  });
  map.addEventListener('click', (e) => {
    const far = starts.map((s) => { const p = place(s.junction); return Math.hypot(p.x - e.offsetX, p.y - e.offsetY); });
    const i = far.indexOf(Math.min(...far));
    if (far[i] < 40) startAt(i);
  });
  return map;
}

/** Choosing where to start on roads that connect. The rest is decided on the way. */
export function roadsPage(app: App, c: Roads, { list, more }: RideParts): HTMLElement {
  const { choice } = app;
  const { starts } = c.file.network!;
  const startAt = (i: number) => { choice.place = i; choice.way = 0; app.render(); };
  const arms = c.arms(starts[choice.place].junction);
  const segments = findSegments(c).sort((a, b) => a.kind.localeCompare(b.kind) || b.gain - a.gain);
  const numbered = (names: string[]) => names.map((name, i) => ({ id: String(i), name }));
  return h('div', { class: 'ride-layout' },
    list,
    h('section', { class: 'course-view' },
      app.settings.profileSet ? null : profileCard(app),
      quickStart(app),
      h('div', { class: 'course-head' }, h('div', {}, h('h2', {}, c.file.name),
        h('p', {}, `${roadsText(c)}. Choose left, right or straight on at every junction, and ride for as long as you like.`))),
      h('div', { class: 'course-figure' }, startMap(app, c, startAt),
        segmentList(app, segments, leaderboards(app.rides, c.file.id), () => '')),
      h('div', { class: 'options' },
        selectField('Start in', numbered(starts.map((s) => s.name)), String(choice.place), (i) => startAt(Number(i))),
        selectField('Set off along', numbered(arms.map((a) => `${c.nameOf(a.edge, a.dir)}, ${compass(c.leaving(a.edge, a.dir))}`)),
          String(choice.way), (i) => { choice.way = Number(i); }),
        weatherField(app)),
      more([paceInUse(app), seasonInUse(app)], ...companyFields(app, false), seasonField(app)),
      goRow(app),
      c.file.attribution ? h('p', { class: 'small' }, c.file.attribution) : null));
}
