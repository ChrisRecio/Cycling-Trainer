/** What a key can stand for during a ride. */
export type RideAction =
  | 'pause' | 'harder' | 'easier' | 'minute' | 'skip' | 'hold' | 'tuck' | 'camera' | 'photo' | 'endTest' | 'rejoin' | 'turn' | 'left' | 'right'
  | 'bare' | 'rate' | 'lock' | 'lockUp' | 'lockDown' | 'demoUp' | 'demoDown';

/** What decides which keys mean something. */
export interface KeyState {
  demo: boolean;
  paused: boolean;
  racing: boolean;
  inWorkout: boolean;
  /** The workout can be made harder, longer and so on. */
  adjustable: boolean;
  inRamp: boolean;
  pace: boolean;
  trail: boolean;
  canTuck: boolean;
  locked: boolean;
}

export type Press = Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey'>;

interface KeyRule {
  key: string;
  action: RideAction;
  when?: (s: KeyState, e: Press) => boolean;
  /** Holding the key down does it only once. */
  once?: boolean;
}

const workoutKey = (key: string, action: RideAction): KeyRule =>
  ({ key, action, once: true, when: (s, e) => s.adjustable && !s.paused && !e.ctrlKey });

/** The first rule that fits decides. */
const RULES: KeyRule[] = [
  { key: 'escape', action: 'pause' },
  workoutKey('arrowup', 'harder'), workoutKey('arrowdown', 'easier'), workoutKey('m', 'minute'), workoutKey('n', 'skip'),
    workoutKey('t', 'hold'),
  { key: 'a', action: 'tuck', once: true },
  { key: 'c', action: 'camera' },
  { key: 'p', action: 'photo', once: true },
  { key: 'e', action: 'endTest', when: (s) => s.inRamp && !s.paused },
  { key: 'g', action: 'rejoin', when: (s) => s.pace },
  { key: 'u', action: 'turn', once: true },
  { key: 'arrowleft', action: 'left', when: (s) => s.trail },
  { key: 'arrowright', action: 'right', when: (s) => s.trail },
  { key: 'h', action: 'bare' },
  { key: 'f', action: 'rate' },
  { key: 'l', action: 'lock', once: true, when: (s) => !s.inWorkout },
  { key: 'arrowup', action: 'lockUp', when: (s) => s.locked },
  { key: 'arrowdown', action: 'lockDown', when: (s) => s.locked },
  { key: 'arrowup', action: 'demoUp', when: (s) => s.demo },
  { key: 'arrowdown', action: 'demoDown', when: (s) => s.demo },
];

/** What a key press asks for: `null` when it means nothing here, and `'held'` when it was already done as the key went down. */
export function actionFor(e: Press, s: KeyState): RideAction | 'held' | null {
  const key = e.key.toLowerCase();
  const rule = RULES.find((r) => r.key === key && (!r.when || r.when(s, e)));
  if (!rule) return null;
  return rule.once && e.repeat ? 'held' : rule.action;
}

/** The keys that do something right now, with what they do. */
export function keyHints(s: KeyState): [string, string][] {
  const list: [boolean, string, string][] = [
    [s.demo && !s.inWorkout, '↑ ↓', 'power'],
    [s.adjustable, '↑ ↓', 'intensity'], [s.adjustable, 'M', 'minute more'],
    [s.adjustable, 'N', 'next step'], [s.adjustable, 'T', 'trainer hold on or off'],
    [!s.inWorkout, 'L', 'hold power'],
    [s.canTuck, 'A', 'aero bars'], [s.pace, 'G', 'bring group back'],
    [s.trail, '← →', 'left or right'], [!s.racing, 'U', 'turn around'],
    [true, 'C', 'camera'], [true, 'P', 'photo'], [true, 'H', 'hide numbers'], [true, 'F', 'frame rate'], [true, 'F11', 'full screen'],
      [true, 'Esc', 'pause'],
  ];
  return list.filter(([now]) => now).map(([, key, what]) => [key, what]);
}
