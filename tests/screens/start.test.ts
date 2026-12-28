// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Course } from '../../src/shared/course';
import { button, field, fill, launch, listed, press, ridden, settle, text, TRAINER } from './app';
import { bundled } from '../helpers';

vi.mock('../../src/renderer/world/loading', () => ({ loadAhead: vi.fn(), loadWorld: vi.fn() }));
vi.mock('../../src/renderer/ride/rideScreen', () => ({ RideScreen: vi.fn() }));

const mirror = new Course(bundled('mirror-lake'));
afterEach(() => { document.body.innerHTML = ''; });

describe('starting up', () => {
  it('says what went wrong, and that the rides are safe', async () => {
    await launch({}, { settings: () => Promise.reject(new Error('settings.json is locked.')) });
    expect(text('[role=alert]')).toContain('could not start: settings.json is locked. Your rides are safe');
  });

  it('opens the route looked at last, or Lake Placid', async () => {
    await launch({ courseId: 'mirror-lake' });
    expect(text('h2')).toBe('Mirror Lake Loop');
    await launch({ courseId: 'gone' });
    expect(text('h2')).toBe('Ironman Lake Placid');
  });

  it('leaves out a route that cannot be read', async () => {
    await launch({}, { courses: [{ ...bundled('mirror-lake'), points: [] }, bundled('mount-diablo')] });
    expect(document.querySelectorAll('.course-list .course')).toHaveLength(1);
  });

  it('asks a new rider to check weight and FTP once', async () => {
    const desk = await launch({ profileSet: false });
    expect(text()).toContain('Before you ride: are these right?');
    await press('These are right');
    expect(text()).not.toContain('Before you ride');
    expect(desk.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ profileSet: true }));
  });
});

describe('the tabs', () => {
  it('each show their own page', async () => {
    await launch();
    const seen: string[] = [];
    for (const name of ['Races', 'Workouts', 'Trainer and sensors', 'Past rides', 'Settings', 'Ride']) {
      await press(name);
      expect(text('nav [aria-current=page]')).toBe(name);
      seen.push(text());
    }
    expect(new Set(seen).size).toBe(6);
  });

  it('keep what is being typed when a sensor wakes up, and show the news afterwards', async () => {
    const desk = await launch({ devices: [TRAINER] });
    await press('Settings');
    const weight = field('Your weight');
    weight.focus();
    const [[onAnt]] = desk.onAnt.mock.calls;
    onAnt({ type: 'signal', kind: 'trainer', live: true });
    expect(weight.isConnected).toBe(true);
    expect(text('.links')).toContain('Trainer: Connected');
    weight.blur();
    await settle();
    expect(weight.isConnected).toBe(false);
  });

  it('offer an update that is ready', async () => {
    const desk = await launch();
    const [[onUpdate]] = desk.onUpdate.mock.calls;
    onUpdate({ state: 'ready', version: '9.9.9' });
    await press('Restart to update to 9.9.9');
    expect(desk.installUpdate).toHaveBeenCalledOnce();
  });
});

describe('choosing a route', () => {
  it('narrows the list by words and by time, and says when nothing fits', async () => {
    await launch();
    const shown = () => [...document.querySelectorAll<HTMLElement>('.course-list .course')].filter((x) => !x.hidden)
      .map((x) => x.querySelector('strong')!.textContent);
    expect(shown()).toHaveLength(4);
    await fill('Find a route', 'mirror');
    expect(shown()).toEqual(['Mirror Lake Loop']);
    await fill('Find a route', 'nowhere at all');
    expect(shown()).toEqual([]);
    await press('Show all');
    await fill('Time for a lap', 'Up to 30 min');
    expect(shown()).toContain('Mirror Lake Loop');
    expect(shown()).not.toContain('Ironman Lake Placid');
  });

  it('remembers the choice', async () => {
    const desk = await launch();
    await press('Mount Diablo');
    expect(text('h2')).toBe('Mount Diablo');
    expect(desk.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ courseId: 'mount-diablo' }));
  });

  it('rides a climb of the course, or the last stretch, instead of all of it', async () => {
    await launch({ courseId: 'ironman-lake-placid' });
    await fill('Which part', 'The last 10');
    expect(text('.course-head')).toContain('Part of the course');
    expect(text('.course-head')).toMatch(/: 10\.0 km, /);
    await fill('Which part', 'The whole course');
    expect(text('.course-head')).not.toContain('Part of the course');
  });

  it('counts the climbing and the time of every lap', async () => {
    await launch({ courseId: 'mirror-lake' });
    const km = () => Number(/([\d.]+) km/.exec(text('.course-head p'))![1]);
    await fill('Laps', '1');
    const single = km();
    await fill('Laps', '3');
    expect(km()).toBeCloseTo(single * 3, 0);
  });

  it('offers to race only past rides that cover the start', async () => {
    const past = listed(ridden(mirror, { id: 'ride-9' }));
    await launch({ courseId: 'mirror-lake' }, { rides: [past] });
    const ghosts = () => [...field<HTMLSelectElement>('Race a past ride').options].map((x) => x.value);
    expect(ghosts()).toEqual(['', 'ride-9']);
    await press('Mount Diablo');
    expect(ghosts()).toEqual(['']);
    expect(field<HTMLSelectElement>('Race a past ride').disabled).toBe(true);
  });

  it('removes an imported route only after asking', async () => {
    const own = { ...bundled('mirror-lake'), id: 'own-1', name: 'My loop', kind: undefined };
    let files = [bundled('mount-diablo'), own];
    const desk = await launch({ courseId: 'own-1' }, {
      courses: async () => files, deleteCourse: async () => { files = files.slice(0, 1); },
    });
    await press('Remove');
    await press('Keep it');
    expect(desk.deleteCourse).not.toHaveBeenCalled();
    await press('Remove');
    await press('Remove route');
    expect(desk.deleteCourse).toHaveBeenCalledWith('own-1');
    expect(text('h2')).toBe('Mount Diablo');
  });

  it('says why a GPX file could not be used, and opens one that could', async () => {
    let answer: object = { error: 'This file has no heights.' };
    let files = [bundled('mount-diablo')];
    await launch({}, { importGpx: async () => answer, courses: async () => files });
    await press('Import a GPX route');
    expect(text('dialog')).toContain('This file has no heights.');
    await press('OK');
    answer = { course: { id: 'mirror-lake' } };
    files = [...files, bundled('mirror-lake')];
    await press('Import a GPX route');
    expect(text('h2')).toBe('Mirror Lake Loop');
  });
});

describe('the way into a ride', () => {
  it('needs a trainer first', async () => {
    const desk = await launch();
    expect(button('Ride').disabled).toBe(true);
    await press('Set up your trainer');
    expect(text('nav [aria-current=page]')).toBe('Trainer and sensors');
    expect(desk.antScan).toHaveBeenCalled();
  });

  it('is open while the trainer still sleeps', async () => {
    await launch({ devices: [TRAINER] });
    expect(button('Ride').disabled).toBe(false);
    expect(text()).toContain('Your trainer is asleep.');
  });
});
