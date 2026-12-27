import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Course } from '../src/shared/course';
import { isSeason, pickSeason } from '../src/shared/timeOfYear';
import { installHaze, light, setWeather } from '../src/renderer/world/sky';
import { installSnow, leafColour, look, lookOf, setSeason, snowAt, snowcapped } from '../src/renderer/world/season';
import { installSunlight } from '../src/renderer/world/sunlight';
import { freezes } from '../src/renderer/world/water';

const on = (month: number) => new Date(2026, month - 1, 15);
const summer = () => { setSeason('adirondack', 'summer'); setWeather('day'); installHaze(); installSunlight(85, false); installSnow(); };
afterEach(summer);

describe('time of year', () => {
  it('follows the calendar unless one is picked', () => {
    expect([1, 3, 6, 9, 11, 12].map((m) => pickSeason('date', 44, on(m)))).toEqual(['winter', 'spring', 'summer', 'autumn', 'autumn', 'winter']);
    expect(pickSeason('date', -35, on(1))).toBe('summer');
    expect(pickSeason('autumn', 44, on(1))).toBe('autumn');
  });

  it('knows what the settings file may hold', () => {
    expect(isSeason('date')).toBe(true);
    expect(isSeason('winter')).toBe(true);
    expect(isSeason('monsoon')).toBe(false);
    expect(isSeason(undefined)).toBe(false);
  });

  it('covers every bundled course', () => {
    for (const f of readdirSync('courses').filter((n) => n.endsWith('.json'))) {
      const course = new Course(JSON.parse(readFileSync(`courses/${f}`, 'utf8')));
      for (const s of ['spring', 'summer', 'autumn', 'winter'] as const) {
        const l = lookOf(course.file.theme, s);
        expect(l.leaves === 'turned' ? l.hues.length > 3 : true, `${f} ${s}`).toBe(true);
      }
    }
  });

  it('gives each kind of country its own winter', () => {
    expect(lookOf('lava', 'winter').leaves).toBe('green');
    expect(lookOf('redwood', 'winter')).toMatchObject({ leaves: 'green', snowLine: Infinity });
    setSeason('adirondack', 'winter');
    expect(snowAt(100)).toBe(1);
    setSeason('cascadia', 'winter');
    expect(snowAt(20)).toBe(0);
    expect(snowAt(900)).toBe(1);
    expect(look.leaves).toBe('bare');
    setSeason('cascadia', 'summer');
    expect(snowAt(900)).toBe(0);
  });

  it('turns rain into snow only where snow lies', () => {
    setSeason('laurentian', 'winter');
    setWeather('rain');
    expect(light).toMatchObject({ wet: 0, snowing: true });
    setSeason('cascadia', 'winter');
    setWeather('rain');
    expect(light.wet).toBe(1);
    expect(light.snowing).toBeUndefined();
  });

  it('writes snow into the shaders, and takes it out again', () => {
    const plain = THREE.ShaderChunk.lights_physical_fragment;
    expect(plain).not.toContain('SNOWCAP');
    setSeason('adirondack', 'winter');
    installHaze();
    installSunlight(85, false);
    installSnow();
    expect(THREE.ShaderChunk.lights_physical_fragment).toContain('SNOWCAP');
    expect(THREE.ShaderChunk.fog_pars_fragment.split('float snowLies(').length).toBe(2);
    expect(THREE.ShaderChunk.fog_pars_fragment.split('uniform vec4 worldAt').length).toBe(2);
    expect(snowcapped(new THREE.MeshStandardMaterial(), 0.5).defines).toMatchObject({ SNOWCAP: '0.50', STANDARD: '' });
    summer();
    expect(THREE.ShaderChunk.lights_physical_fragment).toBe(plain);
  });

  it('colours broad leaves in autumn and leaves conifers green', () => {
    setSeason('adirondack', 'autumn');
    const c = new THREE.Color();
    expect(leafColour(true, 0.05, 7, c)).toBe(true);
    expect(c.r).toBeGreaterThan(c.g * 1.5);
    expect(leafColour(false, 0.05, 7, c)).toBe(false);
    expect(c.g).toBeGreaterThan(0.8);
  });

  it('freezes small lakes, but not the sea or a great lake', () => {
    const lake = (level: number, side: number) => ({ level, rings: [[[0, 0], [side, 0], [side, side], [0, side]]] as [number, number][][] });
    expect(freezes(lake(560, 800))).toBe(false);
    setSeason('adirondack', 'winter');
    expect(freezes(lake(560, 800))).toBe(true);
    expect(freezes(lake(0, 800))).toBe(false);
    expect(freezes(lake(174, 9000))).toBe(false);
  });
});
