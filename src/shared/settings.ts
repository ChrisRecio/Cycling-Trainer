import { DEFAULT_SETTINGS, DEVICE_KINDS, RIDE_NUMBERS, type SavedDevice, type Settings } from './api';
import { BIKES } from './bikes';
import { cleanVoice } from './cues';
import { PACE_RANGE } from './pace';
import { cleanConditions } from './raceDay';
import { cleanFuel } from './rehearsal';
import { cleanLook } from './riderLook';
import { cleanSeason } from './season';
import { VOLUMES, type Volumes } from './sounds';
import { isSeason } from './timeOfYear';
import { GOAL_MAX, type WeeklyGoal } from './training';
import { isWeather } from './weather';
import { FTP_RANGE } from './workout';

/** Settings as a file or a screen gave them, with everything that makes no sense replaced by what the app starts with. */
export function cleanSettings(given: unknown): Settings {
  const s = (isObject(given) ? given : {}) as Partial<Settings>;
  const D = DEFAULT_SETTINGS;
  const flag = (v: unknown, fallback: boolean) => (v === undefined ? fallback : !!v);
  return {
    riderKg: within(s.riderKg, 30, 200, D.riderKg),
    bikeKg: within(s.bikeKg, 4, 30, D.bikeKg),
    cda: within(s.cda, 0.15, 0.7, D.cda),
    crr: within(s.crr, 0.002, 0.012, D.crr),
    drafting: flag(s.drafting, D.drafting),
    ftp: Math.round(within(s.ftp, FTP_RANGE.min, FTP_RANGE.max, D.ftp)),
    units: s.units === 'imperial' ? 'imperial' : 'metric',
    trainerFeel: within(s.trainerFeel, 0, 1, D.trainerFeel),
    bots: Math.round(within(s.bots, 0, 40, D.bots)),
    paceWkg: s.paceWkg ? within(s.paceWkg, PACE_RANGE.min, PACE_RANGE.max, D.paceWkg) : 0,
    sound: flag(s.sound, D.sound),
    loudness: within(s.loudness, 0, 1, D.loudness),
    volumes: cleanVolumes(s.volumes),
    voice: cleanVoice(s.voice),
    graphics: s.graphics === 'light' ? 'light' : 'full',
    weather: isWeather(s.weather) ? s.weather : D.weather,
    timeOfYear: isSeason(s.timeOfYear) ? s.timeOfYear : D.timeOfYear,
    bike: BIKES.find((b) => b.id === s.bike)?.id ?? D.bike,
    bikeColor: typeof s.bikeColor === 'string' && /^#[0-9a-f]{6}$/i.test(s.bikeColor) ? s.bikeColor : D.bikeColor,
    look: cleanLook(s.look),
    devices: cleanDevices(s.devices),
    hidden: RIDE_NUMBERS.map((n) => n.id).filter((id) => Array.isArray(s.hidden) && s.hidden.includes(id)),
    profileSet: flag(s.profileSet, D.profileSet),
    courseId: typeof s.courseId === 'string' ? s.courseId : '',
    weeklyGoal: cleanGoal(s.weeklyGoal),
    season: cleanSeason(s.season),
    raceDay: cleanConditions(s.raceDay),
    fuel: cleanFuel(s.fuel),
  };
}

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null;

const within = (v: unknown, lo: number, hi: number, fallback: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

function cleanVolumes(given: unknown): Volumes {
  const v = (isObject(given) ? given : {}) as Partial<Volumes>;
  return Object.fromEntries(VOLUMES.map(({ id }) => [id, within(v[id], 0, 1, DEFAULT_SETTINGS.volumes[id])])) as Volumes;
}

/** At most one of each kind, because the app follows one. */
function cleanDevices(given: unknown): SavedDevice[] {
  const list: unknown[] = Array.isArray(given) ? given : [];
  const usable = list.filter((d): d is SavedDevice => {
    if (!isObject(d)) return false;
    const { via, id, name } = d as Partial<SavedDevice>;
    return (via === 'ant' || via === 'ble') && typeof id === 'string' && typeof name === 'string';
  });
  return DEVICE_KINDS.flatMap((kind) => {
    const d = usable.find((x) => x.kind === kind);
    return d ? [{ kind, via: d.via, id: d.id, name: d.name }] : [];
  });
}

function cleanGoal(given: unknown): WeeklyGoal {
  const g = (isObject(given) ? given : {}) as Partial<WeeklyGoal>;
  const unit = g.unit === 'km' || g.unit === 'rides' ? g.unit : 'hours';
  const amount = Number(g.amount);
  return { unit, amount: amount > 0 ? Math.min(GOAL_MAX[unit], amount) : 0 };
}
