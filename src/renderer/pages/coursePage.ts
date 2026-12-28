import type { RideWithEfforts, Settings } from '../../shared/api';
import { Course } from '../../shared/course';
import { RACE_LEVELS, type RaceLevel } from '../../shared/race';
import { leaderboards } from '../../shared/rides';
import { EASY, lapTime, rideTime, usualEffort } from '../../shared/rideTime';
import { type Section, sectionBetween, sectionChoices } from '../../shared/section';
import { findSegments, type Segment } from '../../shared/segments';
import { confirmDelete } from '../ui/dialogs';
import { fmt, h, selectField } from '../ui/dom';
import { pacingCard, pacingField } from '../ui/pacing';
import type { App } from './app';
import { bestPart, bestRoute, partOf, partText } from './boards';
import { pacingPlan } from './plans';
import { profileCard, quickStart } from './quickStart';
import { companyFields, goRow, paceInUse, seasonField, seasonInUse, segmentList, weatherField } from './rideOptions';
import type { RideParts } from './rideParts';
import { Stretch } from './stretch';

/** One course: which part of it to ride, and how. */
export function coursePage(app: App, c: Course, { list, more }: RideParts): HTMLElement {
  const { choice, settings } = app;
  const segments = findSegments(c);
  const stretch = new Stretch(app, c, segments);
  const conditionsChanged = (patch: Partial<Settings>) => { void app.save(patch); app.render(); };
  return h('div', { class: 'ride-layout' },
    list,
    h('section', { class: 'course-view' },
      settings.profileSet ? null : profileCard(app),
      quickStart(app),
      courseHead(app, c),
      h('div', { class: 'course-figure' }, stretch.map,
        segmentList(app, segments, leaderboards(app.rides, c.file.id), (x) => `${fmt.dist(x.start)} ${fmt.distUnit()}: `)),
      stretch.profile,
      h('div', { class: 'options' },
        c.maxLaps > 1 ? lapsField(app, c) : null, partField(app, c, segments), ghostField(app, c), raceField(app), weatherField(app)),
      more([!choice.race && paceInUse(app), !!choice.pacing && 'pacing plan', seasonInUse(app)],
        ...stretch.fields, ...companyFields(app, !!choice.race),
        pacingField(choice, () => usualEffort(settings, c, choice.partOf(c)), app.render), seasonField(app)),
      choice.pacing
        ? pacingCard(pacingPlan(app, c, choice.pacing, choice.partOf(c), settings.raceDay), choice, settings, conditionsChanged,
          app.render) : null,
      goRow(app),
      c.file.attribution ? h('p', { class: 'small' }, c.file.attribution) : null));
}

/** The course's name, what the chosen part of it takes, and your best time for that. */
function courseHead(app: App, c: Course): HTMLElement {
  const { choice, settings } = app;
  const part = choice.partOf(c);
  const partly = choice.isPart(c, part);
  const climbing = partly ? c.climbing(part.start, part.finish) : c.gainPerLap * choice.laps;
  const seconds = partly ? rideTime(settings, c, part) : lapTime(settings, c) * choice.laps;
  const remove = async () => {
    await window.api.deleteCourse(c.file.id);
    await app.loadCourses();
    choice.select(app.firstCourse);
    app.render();
  };
  return h('div', { class: 'course-head' },
    h('div', {}, h('h2', {}, c.file.name),
      h('p', {}, partly ? `Part of the course, ${partText(part)}: ` : '',
        `${fmt.distU(part.finish - part.start)}, ${fmt.height(climbing)} of climbing. `,
        `About ${fmt.about(seconds)} at ${Math.round(settings.ftp * EASY)} W.`),
      partly ? bestPart(app, c, part) : bestRoute(app, c, choice.laps)),
    c.file.kind ? null : h('button', {
      class: 'danger',
      onClick: () => confirmDelete(`Remove "${c.file.name}"? Rides on it stay, but can no longer be raced or exported.`,
        'Remove route', remove),
    }, 'Remove'));
}

function lapsField(app: App, c: Course): HTMLElement {
  const { choice } = app;
  return selectField('Laps', Array.from({ length: c.maxLaps }, (_, i) => ({ id: String(i + 1), name: String(i + 1) })),
    String(choice.laps), (laps) => {
    choice.laps = Number(laps);
    choice.set(c, sectionBetween(choice.start, choice.finish ?? Infinity, c.lapLength * choice.laps));
    app.render();
  });
}

/** The whole course, one of its climbs, its last stretch, or a part of your own. */
function partField(app: App, c: Course, segments: Segment[]): HTMLElement {
  const { choice, settings } = app;
  const parts = sectionChoices(c, segments, settings.units === 'imperial');
  const part = choice.partOf(c);
  const same = (s: Section) => Math.abs(s.start - part.start) < 1 && Math.abs(s.finish - part.finish) < 1;
  const picked = choice.isPart(c, part) ? parts.find(same)?.id ?? 'own' : '';
  return selectField('Which part', [
    { id: '', name: 'The whole course' },
    ...(picked === 'own' ? [{ id: 'own', name: 'The part you chose' }] : []),
    ...parts.map((p) => ({ id: p.id, name: p.climb ? `${p.climb}, ${fmt.distU(p.at!)}` : `The last ${p.last} ${fmt.distUnit()}` })),
  ], picked, (id) => {
    const p = parts.find((x) => x.id === id);
    if (p) choice.laps = 1;
    choice.set(c, p ?? { start: 0, finish: c.lapLength * choice.laps });
    app.render();
  });
}

/** Rides that cover the first stretch from the chosen start, so there is something to race. */
function ghostField(app: App, c: Course): HTMLElement {
  const { choice } = app;
  const past = app.rides.filter((r) => r.courseId === c.file.id && !r.demo && !r.turned
    && r.startDistance <= choice.start + 20 && r.startDistance + r.distance > choice.start + 500);
  if (!past.some((r) => r.id === choice.ghostId)) choice.ghostId = '';
  const name = (r: RideWithEfforts) => {
    const part = partOf(r, c);
    const how = r.finish ? `finished in ${fmt.time(r.finish.seconds)}` : `${fmt.distU(r.distance)} in ${fmt.time(r.seconds)}`;
    return `${fmt.date(r.startedAt)}, ${part ? `${partText(part)}, ` : ''}${how}`;
  };
  return selectField('Race a past ride',
    [{ id: '', name: past.length ? 'No' : 'None from this start point yet' }, ...past.map((r) => ({ id: r.id, name: name(r) }))],
    choice.ghostId, (id) => { choice.ghostId = id; }, { disabled: !past.length });
}

const raceField = ({ choice, render }: App): HTMLElement =>
  selectField<RaceLevel | ''>('Race simulated riders', [{ id: '', name: 'No' }, ...RACE_LEVELS], choice.race,
    (level) => { choice.race = level; render(); });
