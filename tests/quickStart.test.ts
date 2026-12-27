import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { hasWords, lastSetup, recentCourses } from '../src/shared/quickStart';
import { Roads } from '../src/shared/roads';
import { bundled } from './helpers';

const lake = new Course(bundled('ironman-lake-placid'));
const mirror = new Course(bundled('mirror-lake'));
const roads = new Roads(bundled('lake-placid-roads'));
const courses = [lake, mirror, roads];
type Past = Parameters<typeof lastSetup>[0][number];
const ride = (o: Partial<Past>): Past => ({ courseId: 'ironman-lake-placid', startDistance: 0, laps: 1, ...o });

describe('the last ride once more', () => {
  it('brings back the part, the race and the plan', () => {
    const setup = lastSetup([ride({
      startDistance: 20000, finishDistance: 45000, race: { level: 'harder' } as Past['race'], pacing: { effort: 72, fuel: { carbs: 60, fluid: 500 } } as Past['pacing'],
    })], courses);
    expect(setup).toEqual({ course: lake, laps: 1, start: 20000, finish: 45000, race: 'harder', pacing: 72, rehearse: true, place: 0, way: 0 });
  });

  it('passes over workouts, season races and routes that are gone', () => {
    const setup = lastSetup([
      ride({ workout: { name: 'X' } as Past['workout'] }), ride({ race: { level: 'even', season: { id: 1, stage: 0 } } as unknown as Past['race'] }),
      ride({ courseId: 'deleted' }), ride({ courseId: 'mirror-lake', laps: 3 }),
    ], courses);
    expect([setup?.course, setup?.laps, setup?.finish]).toEqual([mirror, 3, null]);
    expect(lastSetup([ride({ courseId: 'deleted' })], courses)).toBeNull();
  });

  it('rides the whole route when the part is no longer on it', () => {
    const setup = lastSetup([ride({ courseId: 'mirror-lake', startDistance: 20000, finishDistance: 30000 })], courses)!;
    expect([setup.start, setup.finish]).toEqual([0, null]);
  });

  it('sets off from the same place along the same road', () => {
    const place = roads.file.network!.starts.length - 1;
    const arms = roads.arms(roads.file.network!.starts[place].junction);
    const { edge, dir } = arms[arms.length - 1];
    const { id, length } = roads.edges[edge];
    const setup = lastSetup([ride({ courseId: 'lake-placid-roads', route: [[id, dir > 0 ? 0 : length, dir > 0 ? length / 2 : length / 2]] })], courses)!;
    const { junction } = roads.file.network!.starts[setup.place];
    expect(roads.arms(junction)[setup.way]).toEqual({ edge, dir });
    expect([setup.start, setup.finish]).toEqual([0, null]);
  });
});

describe('finding a route', () => {
  it('lists the courses ridden last, each once', () => {
    const rides = ['mirror-lake', 'mirror-lake', 'gone', 'lake-placid-roads', 'ironman-lake-placid'].map((courseId) => ({ courseId }));
    expect(recentCourses(rides, courses, 2)).toEqual([mirror, roads]);
  });

  it('does not mind accents, hyphens or the order of words', () => {
    expect(hasWords('Ironman Mont-Tremblant Québec', 'quebec mont tremblant')).toBe(true);
    expect(hasWords("Ironman Coeur d'Alene", 'dalene')).toBe(true);
    expect(hasWords('Mirror Lake Loop', '')).toBe(true);
    expect(hasWords('Mirror Lake Loop', 'mirror kona')).toBe(false);
  });
});
