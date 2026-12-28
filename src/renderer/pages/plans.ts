import { Course } from '../../shared/course';
import { PacingPlan } from '../../shared/pacing';
import type { Conditions } from '../../shared/raceDay';
import type { Section } from '../../shared/section';
import type { App } from './app';

let last: { key: string; plan: PacingPlan } | null = null;

/** The pacing plan for a stretch. Working one out takes a while, so the newest is kept. */
export function pacingPlan(app: App, c: Course, effort: number, { start, finish }: Section, conditions: Conditions): PacingPlan {
  const { riderKg, bikeKg, cda, crr, ftp } = app.settings;
  const body = { riderKg, bikeKg, cda, crr };
  const key = JSON.stringify([c.file.id, effort, start, finish, body, ftp, conditions]);
  if (last?.key !== key) last = { key, plan: new PacingPlan({ course: c, start, finish, body, ftp, effort, conditions }) };
  return last.plan;
}
