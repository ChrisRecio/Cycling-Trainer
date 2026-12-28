/** How your own rider looks. It changes nothing about power or speed. */
export const JERSEYS = [
  { id: 'band', name: 'Chest band' },
  { id: 'plain', name: 'One colour with trim' },
  { id: 'hoops', name: 'Hoops' },
  { id: 'halves', name: 'Two halves' },
  { id: 'sash', name: 'Diagonal sash' },
  { id: 'fade', name: 'Fade' },
  { id: 'sleeves', name: 'Contrast sleeves' },
] as const;
export type JerseyId = (typeof JERSEYS)[number]['id'];

export const HELMETS = [
  { id: 'road', name: 'Vented road helmet' },
  { id: 'aero', name: 'Smooth aero helmet' },
  { id: 'timetrial', name: 'Time trial helmet with a long tail' },
] as const;
export type HelmetId = (typeof HELMETS)[number]['id'];

/** Skin tones tint the rider's own picture, so white means as photographed. */
export const SKINS = [
  { id: 'light', name: 'Light', color: 0xffffff }, { id: 'fair', name: 'Fair', color: 0xf2dccb },
    { id: 'medium', name: 'Medium', color: 0xe3bd9d },
  { id: 'tan', name: 'Tan', color: 0xc99a78 }, { id: 'brown', name: 'Brown', color: 0x9a6a4c },
    { id: 'dark', name: 'Dark', color: 0x6d4733 },
] as const;
export const HAIRS = [
  { id: 'black', name: 'Black', color: 0x15110f }, { id: 'dark', name: 'Dark brown', color: 0x2a1c14 },
    { id: 'brown', name: 'Brown', color: 0x4a3220 },
  { id: 'light', name: 'Light brown', color: 0x6f4a2a }, { id: 'blond', name: 'Blond', color: 0x9a7446 },
    { id: 'red', name: 'Red', color: 0x7a2f14 }, { id: 'grey', name: 'Grey', color: 0x8b8782 },
] as const;

export interface RiderLook {
  body: 'm' | 'f';
  skin: (typeof SKINS)[number]['id'];
  hair: (typeof HAIRS)[number]['id'];
  jersey: JerseyId;
  /** Main and second colour of the jersey, and the helmet's, as #rrggbb. */
  jerseyColor: string;
  trimColor: string;
  helmet: HelmetId;
  helmetColor: string;
}

export const DEFAULT_LOOK: RiderLook = {
  body: 'm', skin: 'light', hair: 'brown', jersey: 'band', jerseyColor: '#e0a008', trimColor: '#12343b', helmet: 'road',
    helmetColor: '#e0a008',
};

const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Keeps every choice that makes sense and fills in the rest. */
export function cleanLook(v: unknown): RiderLook {
  const s = (v && typeof v === 'object' ? v : {}) as Partial<RiderLook>;
  const D = DEFAULT_LOOK;
  const pick = <T extends string>(list: readonly { id: T }[], x: unknown, fallback: T) => list.find((e) => e.id === x)?.id ?? fallback;
  const color = (x: unknown, fallback: string) => (isColor(x) ? x.toLowerCase() : fallback);
  return {
    body: s.body === 'f' ? 'f' : 'm', skin: pick(SKINS, s.skin, D.skin), hair: pick(HAIRS, s.hair, D.hair),
    jersey: pick(JERSEYS, s.jersey, D.jersey), jerseyColor: color(s.jerseyColor, D.jerseyColor), trimColor: color(s.trimColor, D.trimColor),
    helmet: pick(HELMETS, s.helmet, D.helmet), helmetColor: color(s.helmetColor, D.helmetColor),
  };
}

const hex = (c: string) => Number.parseInt(c.slice(1), 16);

/** The same choices as the numbers a drawn rider is made from. */
export function drawnLook(l: RiderLook) {
  return {
    jersey: hex(l.jerseyColor), accent: hex(l.trimColor), design: l.jersey, helmet: l.helmet, helmetColor: hex(l.helmetColor),
    skin: SKINS.find((s) => s.id === l.skin)!.color, hair: HAIRS.find((s) => s.id === l.hair)!.color, female: l.body === 'f',
  };
}
