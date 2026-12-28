/** What a paired phone may ask of a ride. */
export const REMOTE_COMMANDS = ['pause', 'resume', 'end', 'harder', 'easier', 'skip', 'minute', 'hold', 'lock', 'camera', 'photo', 'tuck',
  'rejoin', 'turn', 'left', 'right'] as const;
export type RemoteCommand = (typeof REMOTE_COMMANDS)[number];

/** What the phone shows, ready to print. */
export interface RemoteState {
  paused: boolean;
  watts: string;
  heart: string;
  cadence: string;
  speed: string;
  grade: string;
  left: string;
  time: string;
  /** What the trainer is asked for: a workout step, a held power, or nothing. */
  goal: { title: string; value: string; detail: string } | null;
  /** The roads left and right of the one you will take at the next junction. */
  junction?: { left?: string; right?: string };
  /** The commands that do something right now. */
  can: RemoteCommand[];
  /** Labels that differ with the state of things. */
  holding: boolean;
  tucked: boolean;
}

export interface RemoteStatus {
  on: boolean;
  /** Addresses of this PC on the home network, the likeliest first. */
  urls: string[];
  /** The number to type on a phone that is being paired. */
  code: string | null;
  phones: { id: string; name: string }[];
  problem: string;
}
