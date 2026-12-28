import fs from 'node:fs';
import path from 'node:path';
import { Course, type CourseFile } from '../src/shared/course';

export function bundled(id: string): CourseFile {
  return JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../courses', `${id}.json`), 'utf8')) as CourseFile;
}

/** A straight road north whose height is set by `z(distance)`. */
export function straight(lengthM: number, z: (d: number) => number, laps = 1): Course {
  const points: [number, number, number][] = [];
  const perDegree = (Math.PI / 180) * 6371008.8;
  for (let d = 0; d <= lengthM; d += 15) points.push([-74, 44 + d / perDegree, z(d)]);
  return new Course({ id: 'test', name: 'Test road', location: '', laps, theme: 'adirondack', points });
}
