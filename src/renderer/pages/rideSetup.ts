import { DEFAULT_SETTINGS, type RecoveredRide, type Settings } from '../../shared/api';
import { Course } from '../../shared/course';
import type { RaceSetup } from '../../shared/race';
import { cleanConditions, type Conditions } from '../../shared/raceDay';
import type { Fuel } from '../../shared/rehearsal';
import { Ghost, type Ride, type RideScene } from '../../shared/rides';
import { startList } from '../../shared/rivals';
import { Roads, Trail } from '../../shared/roads';
import { seasonEntries } from '../../shared/season';
import { finishOf, RideSession } from '../../shared/session';
import { pickSeason } from '../../shared/timeOfYear';
import { pickWeather } from '../../shared/weather';
import { type Workout, WorkoutRun } from '../../shared/workout';
import type { App } from './app';
import { Choice } from './choice';
import { pacingPlan } from './plans';

/** What a new ride and one that is carried on differ in. */
interface Terms {
  id: string;
  startedAt: string;
  start: number;
  laps: number;
  finishDistance?: number;
  /** Percentage of FTP to plan for, or 0 without a pacing plan. */
  effort: number;
  conditions: Conditions;
  fuel: Fuel | null;
  ftp: number;
  scene: RideScene;
  race: RaceSetup | null | undefined;
  path: Course;
  run: WorkoutRun | null;
  resume: { ride: Ride; away: number } | null;
}

export interface RideRequest { demo: boolean; workout?: Workout; cutOff?: RecoveredRide; stage?: number }

/** The way the rider chose to set off on connected roads. */
export function setOff(choice: Choice, r: Roads): { edge: number; dir: 1 | -1 } {
  const arms = r.arms(r.file.network!.starts[choice.place].junction);
  return arms[choice.way] ?? arms[0];
}

/** A race on the chosen course, with riders who remember the earlier ones. `stage` is its number in the season. */
export function raceSetup({ settings, rides, choice }: App, stage?: number): RaceSetup | null {
  const seed = Math.floor(Math.random() * 2 ** 31);
  const { season } = settings;
  if (stage !== undefined && season) {
    const entries = seasonEntries(season, rides);
    return { level: season.level, riders: entries.length, seed, entries, season: { id: season.id, stage } };
  }
  if (!choice.race) return null;
  const riders = settings.bots || DEFAULT_SETTINGS.bots;
  return { level: choice.race, riders, seed, entries: startList(riders, rides, seed) };
}

/** The weather, season and rider of a ride that starts now. */
function newScene({ riderKg, bikeKg, cda, crr, drafting, weather, timeOfYear }: Settings, c: Course): RideScene {
  return {
    weather: pickWeather(weather), season: pickSeason(timeOfYear, c.file.points[0][1]), body: { riderKg, bikeKg, cda, crr }, drafting,
  };
}

/** A workout is set by time, so it always gets the whole course. */
const wholeCourse = (c: Course) => ({ start: 0, laps: c.maxLaps, finishDistance: undefined, effort: 0 });

function newRide(app: App, c: Course, { workout, stage }: RideRequest): Terms {
  const { settings, choice } = app;
  const roads = c instanceof Roads ? c : null; // with no fixed course to race on
  return {
    id: `ride-${Date.now()}`, startedAt: new Date().toISOString(),
    start: choice.start, laps: choice.laps, finishDistance: choice.finish ?? undefined, effort: choice.pacing,
    ...(workout && wholeCourse(c)),
    conditions: settings.raceDay, fuel: choice.rehearse ? settings.fuel : null, ftp: settings.ftp, scene: newScene(settings, c),
    race: workout || roads ? null : raceSetup(app, stage),
    path: roads ? Trail.from(roads, setOff(choice, roads)) : c,
    run: workout ? new WorkoutRun(workout, settings.ftp) : null, resume: null,
  };
}

/** It goes on as the same rider, or its race would be a different one. */
function carriedOn({ settings, choice }: App, c: Course, { ride, run }: RecoveredRide, workout?: Workout): Terms {
  const roads = c instanceof Roads ? c : null;
  const away = (Date.now() - Date.parse(ride.startedAt)) / 1000 - ride.samples.wall.at(-1)!;
  return {
    id: ride.id, startedAt: ride.startedAt,
    start: ride.startDistance, laps: ride.laps ?? choice.laps, finishDistance: ride.finishDistance, effort: ride.pacing?.effort ?? 0,
    ...(workout && wholeCourse(c)),
    conditions: cleanConditions(ride.pacing?.raceDay), fuel: ride.pacing?.fuel ?? null,
    ftp: ride.ftp ?? settings.ftp, scene: ride.scene ?? newScene(settings, c), race: ride.race,
    path: roads ? ride.route ? new Trail(roads, ride.route) : Trail.from(roads, setOff(choice, roads)) : c,
    run: run ? WorkoutRun.restore(run) : workout ? new WorkoutRun(workout, settings.ftp) : null, resume: { ride, away },
  };
}

/** The past ride to race, if one was chosen and it covers the start. */
async function chosenGhost({ ghostId, start }: Choice): Promise<Ghost | null> {
  const past = ghostId ? await window.api.ride(ghostId) : null;
  return past && Ghost.covers(past, start) ? new Ghost(past, start) : null;
}

/** Everything the ride screen needs to know about the ride, from what the rider chose or from the ride being carried on. */
export async function setUpRide(app: App, c: Course, ask: RideRequest) {
  const { settings } = app;
  const { demo, workout, cutOff } = ask;
  const t = cutOff ? carriedOn(app, c, cutOff, workout) : newRide(app, c, ask);
  const { start, laps, finishDistance, ftp, scene } = t;
  const ghost = workout || cutOff ? null : await chosenGhost(app.choice);
  const plan = t.effort ? pacingPlan(app, c, t.effort, { start, finish: finishOf(c, laps, finishDistance) }, t.conditions) : null;
  const fuel = plan && t.fuel;
  const session = new RideSession({
    course: t.path, laps, resume: t.resume, workout: t.run, botCount: settings.bots, ftp, ghost, body: scene.body, drafting: scene.drafting,
    // A workout sets your power, so a group holding its own would only be lost.
    paceWkg: workout ? 0 : settings.paceWkg,
    race: t.race,
    header: {
      id: t.id, courseId: c.file.id, courseName: c.file.name, startedAt: t.startedAt, startDistance: start,
        ...(finishDistance && { finishDistance }),
      demo, laps, ftp, scene, ...(plan && { pacing: plan.record(fuel) }),
    },
  });
  return { session, plan, fuel, course: t.path, scene };
}
