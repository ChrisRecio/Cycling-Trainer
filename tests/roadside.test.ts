import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planSigns } from '../src/renderer/world/roadside';
import { Course, type CourseFile } from '../src/shared/course';

const load = (id: string) => new Course(JSON.parse(fs.readFileSync(`courses/${id}.json`, 'utf8')) as CourseFile);

describe('road signs', () => {
  it('name the real road just after you turn onto it', () => {
    const course = load('mercer-island');
    const streets = planSigns(course).flatMap(({ d, sign }) => (sign.kind === 'street' ? [[d, sign.name] as const] : []));
    expect(streets.length).toBeGreaterThan(1);
    for (const [d, name] of streets) expect(course.roadName(d)).toBe(name);
  });

  it('warn of hills and bends that are really there', () => {
    for (const id of ['ironman-lake-placid', 'whiteface-mountain', 'old-la-honda']) {
      const course = load(id);
      for (const { d, sign } of planSigns(course)) {
        if (sign.kind === 'hill') {
          expect(Math.round((course.elevation(d + 270) - course.elevation(d + 20)) / 2.5)).toBe(sign.percent);
          expect(Math.abs(sign.percent)).toBeGreaterThanOrEqual(6);
        }
        if (sign.kind === 'bend') {
          const turn = course.segmentHeading(d + 110) - course.segmentHeading(d + 60);
          expect(Math.sign(Math.sin(turn))).toBe(-sign.side); // headings grow to the left
        }
      }
    }
  });

  it('stand on the course, in order and apart from each other', () => {
    for (const f of fs.readdirSync('courses')) {
      const course = load(f.replace('.json', ''));
      const at = planSigns(course).map((s) => s.d);
      at.forEach((d, i) => {
        expect(d).toBeGreaterThan(0);
        expect(d).toBeLessThan(course.lapLength);
        if (i) expect(d - at[i - 1]).toBeGreaterThan(19);
      });
    }
  });
});
