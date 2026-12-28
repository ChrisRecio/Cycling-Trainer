import { bestCurve, curveBefore, GOAL_MAX, goalProgress, trainingHistory, ZONES, type HistoryRide,
  type WeeklyGoal } from '../../shared/training';
import { fmt, h, numberInput, svg } from './dom';
import { driftPanel } from './drift';
import { curveChart } from './powerCurve';

const day = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const hours = (s: number) => `${Math.floor(Math.round(s / 60) / 60)}:${String(Math.round(s / 60) % 60).padStart(2, '0')} h`;
/** Kilometres in a goal are shown in the rider's own unit. */
const shownPerUnit = (unit: WeeklyGoal['unit']) => (unit === 'km' && fmt.distUnit() === 'mi' ? 1 / 1.609344 : 1);
const unitName = (unit: WeeklyGoal['unit']) => (unit === 'km' ? fmt.distUnit() : unit);

/** "3:10 of 5 hours", for the present week. */
export function goalText(rides: HistoryRide[], ftp: number, goal: WeeklyGoal): string | null {
  const p = goalProgress(trainingHistory(rides, ftp).weeks, goal);
  if (!p) return null;
  const k = shownPerUnit(goal.unit);
  const done = goal.unit === 'hours' ? hours(p.done * 3600).replace(' h', '') : goal.unit === 'km' ? (p.done * k).toFixed(1)
    : String(p.done);
  const streak = p.streak > 1 ? ` That makes ${p.streak} weeks in a row.` : '';
  return `${done} of ${Math.round(goal.amount * k * 10) / 10} ${unitName(goal.unit)} this week.${p.met ? ' Goal reached.' : ''}${streak}`;
}

function goalPanel(rides: HistoryRide[], ftp: number, goal: WeeklyGoal, save: (g: WeeklyGoal) => void): HTMLElement {
  const text = goalText(rides, ftp, goal);
  const p = goalProgress(trainingHistory(rides, ftp).weeks, goal);
  const k = shownPerUnit(goal.unit);
  const unit = h('select', { 'aria-label': 'Weekly goal, unit', onChange: () => {
    const next = unit.value as WeeklyGoal['unit'];
    save({ unit: next, amount: goal.amount ? { hours: 4, km: 100, rides: 3 }[next] : 0 });
  } }, ...(['hours', 'km', 'rides'] as const).map((u) => h('option', { value: u, selected: u === goal.unit }, unitName(u))));
  return h('div', { class: 'goal' },
    h('label', {}, 'Weekly goal, 0 for none', h('span', { class: 'field' },
      numberInput(Math.round(goal.amount * k * 10) / 10, 0, Math.floor(GOAL_MAX[goal.unit] * k),
        (v) => save({ unit: goal.unit, amount: v / k }), { step: goal.unit === 'hours' ? 0.5 : 1, 'aria-label': 'Weekly goal' }), unit)),
    p && h('div', { class: 'goal-progress' },
      h('div', { class: p.met ? 'bar met' : 'bar', role: 'progressbar', 'aria-label': 'Weekly goal',
        'aria-valuenow': Math.round(Math.min(1, p.done / goal.amount) * 100) },
        h('i', { style: `width:${Math.min(1, p.done / goal.amount) * 100}%` })),
      h('span', {}, text)));
}

const LENGTH: Record<number, string> = { 5: '5 seconds', 60: '1 minute', 300: '5 minutes', 1200: '20 minutes', 3600: '1 hour' };

/** Weekly totals, best power, time in zones and the fitness trend. */
export function trainingView(rides: HistoryRide[], ftp: number, goal: WeeklyGoal, saveGoal: (g: WeeklyGoal) => void): HTMLElement {
  const t = trainingHistory(rides, ftp);
  const week = t.weeks.at(-1)!;
  const stat = (v: string, name: string) => h('div', { class: 'cell' }, h('b', {}, v), h('span', {}, name));

  const most = Math.max(3600, ...t.weeks.map((w) => w.seconds));
  const bars = h('div', { class: 'week-bars' }, ...t.weeks.map((w, i) => h('div', {
    class: w === week ? 'week now' : 'week', tabindex: 0,
    title: `Week of ${day(w.start)}: ${hours(w.seconds)}, ${fmt.distU(w.distance)}, ${fmt.height(w.ascent)} climbed, ${Math.round(w.kilojoules).toLocaleString()} kJ, load ${Math.round(w.load)}`,
  },
  h('span', { class: 'value' }, w.seconds ? hours(w.seconds).replace(' h', '') : ''),
  h('i', { style: `height:${(w.seconds / most) * 100}%` }),
  h('span', {}, w === week ? 'This week' : (t.weeks.length - 1 - i) % 2 ? '' : day(w.start)))));

  const ever = bestCurve(rides.filter((r) => !r.demo).map((r) => r.stats.curve));
  const zoneTop = Math.max(1, ...t.zoneSeconds);
  return h('div', { class: 'training' },
    h('section', { class: 'panel wide' },
      h('h2', {}, 'This week'),
      h('div', { class: 'stats' },
        stat(String(week.rides), week.rides === 1 ? 'ride' : 'rides'), stat(hours(week.seconds), 'riding'),
          stat(fmt.dist(week.distance), fmt.distUnit()),
        stat(fmt.height(week.ascent), 'climbed'), stat(Math.round(week.kilojoules).toLocaleString(), 'kJ')),
      goalPanel(rides, ftp, goal, saveGoal)),
    h('section', { class: 'panel' }, h('h3', {}, 'Riding time each week'), bars),
    h('section', { class: 'panel' }, h('h3', {}, 'Fitness and fatigue'), trend(t.trend),
      h('p', { class: 'small' },
        'Fitness follows your training load over about six weeks, fatigue over about one. An hour as hard as you can hold is a load of 100.')),
    h('section', { class: 'panel' }, h('h3', {}, 'Best power'),
      ever.length ? curveChart([{ name: 'Ever', kind: 'before', watts: ever },
        { name: 'Last 6 weeks', kind: 'ride', watts: curveBefore(rides, new Date().toISOString()) }]) : null,
      h('table', {}, h('thead', {}, h('tr', {}, ...['', 'Last 6 weeks', 'Ever', 'Set on'].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...t.best.map((b) => h('tr', {}, h('td', {}, LENGTH[b.seconds]),
          h('td', {}, b.recent ? `${b.recent.watts} W` : '--'), h('td', {}, b.ever ? `${b.ever.watts} W` : '--'),
          h('td', {}, b.ever ? fmt.date(b.ever.startedAt) : '')))))),
    h('section', { class: 'panel' }, h('h3', {}, 'Time in power zones, last 6 weeks'),
      h('ul', { class: 'zones' }, ...ZONES.map((z, i) => h('li', {},
        h('span', {}, z.name),
        h('span', {}, ZONES[i + 1] ? `${Math.round(z.from * ftp)} to ${Math.round(ZONES[i + 1].from * ftp) - 1} W`
          : `${Math.round(z.from * ftp)} W and up`),
        h('div', {}, h('i', { style: `width:${(t.zoneSeconds[i] / zoneTop) * 100}%` })),
        h('b', {}, t.zoneSeconds[i] ? hours(t.zoneSeconds[i]) : '--'))))),
    driftPanel(rides));
}

function trend(points: { day: Date; fitness: number; fatigue: number }[]): HTMLElement {
  const [W, H, PAD] = [600, 150, 6];
  const top = Math.max(10, ...points.map((p) => Math.max(p.fitness, p.fatigue))) * 1.08;
  const x = (i: number) => (i / Math.max(1, points.length - 1)) * W;
  const y = (v: number) => H - PAD - (v / top) * (H - 2 * PAD);
  const line = (key: 'fitness' | 'fatigue') => svg('polyline', {
    class: key, points: points.map((p, i) => `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' '),
  });
  const cursor = svg('line', { class: 'cursor', y1: 0, y2: H, x1: W, x2: W });
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img',
    'aria-label': 'Fitness and fatigue over the last weeks' },
    svg('line', { class: 'base', x1: 0, x2: W, y1: H - PAD, y2: H - PAD }), line('fatigue'), line('fitness'), cursor);
  const read = h('div', { class: 'legend' });
  const show = (i: number) => {
    const p = points[i];
    cursor.setAttribute('x1', String(x(i)));
    cursor.setAttribute('x2', String(x(i)));
    read.replaceChildren(h('span', { class: 'fitness' }, `Fitness ${Math.round(p.fitness)}`),
      h('span', { class: 'fatigue' }, `Fatigue ${Math.round(p.fatigue)}`),
      h('span', {}, i === points.length - 1 ? 'today' : day(p.day)));
  };
  const box = h('div', { class: 'trend' }, read, chart,
    h('div', { class: 'ends' }, h('span', {}, day(points[0].day)), h('span', {}, 'Today')));
  chart.addEventListener('pointermove', (e) => {
    const r = chart.getBoundingClientRect();
    show(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - r.left) / r.width) * (points.length - 1)))));
  });
  chart.addEventListener('pointerleave', () => show(points.length - 1));
  show(points.length - 1);
  return box;
}
