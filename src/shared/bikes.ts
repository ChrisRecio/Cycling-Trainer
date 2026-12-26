/** Shapes modelled after well-known bikes. They carry no brand names or logos, and change only the look. */
export const BIKES = [
  { id: 'climber', name: 'All-round race bike, like a Specialized Tarmac' },
  { id: 'aero', name: 'Aero road bike, like a Canyon Aeroad' },
  { id: 'triathlon', name: 'Triathlon bike, like a Trek Speed Concept' },
  { id: 'open', name: 'Aero road bike with an open seat tube, like a Trek Madone' },
  { id: 'vbar', name: 'Aero road bike with a V-shaped stem, like a Cervélo S5' },
  { id: 'curved', name: 'Race bike with curved fork and stays, like a Pinarello Dogma' },
  { id: 'timetrial', name: 'Time trial bike, like a Canyon Speedmax' },
  { id: 'steel', name: 'Classic steel bike, like a Colnago Master' },
  { id: 'beam', name: 'Triathlon bike without a seat tube, like a Cervélo P5X' },
  { id: 'gravel', name: 'Gravel bike, like a Canyon Grizl' },
  { id: 'arch', name: 'Triathlon bike without a down tube, like a Ventum One' },
  { id: 'compact', name: 'Light climbing bike with a sloping frame, like a Giant TCR' },
  { id: 'spokes', name: 'Time trial bike with a three-spoke wheel, like a Pinarello Bolide' },
  { id: 'boom', name: 'Nineties bike without a seat tube, like a Trek Y-Foil' },
  { id: 'wide', name: 'Track-style time trial bike with a wide fork, like a Hope Lotus HB.T' },
  { id: 'touring', name: 'Touring bike with bags and mudguards, like a Surly Long Haul Trucker' },
] as const;
export type BikeId = (typeof BIKES)[number]['id'];

const PAINT = [0xd9dcde, 0x9e1b22, 0x1c3f66, 0x24282d, 0x2f6a4a, 0xc9661f, 0x5a3f86, 0x1f7f86, 0xb99a1f, 0x7b8087];

/** No two of the simulated riders in a ride get the same shape in the same colour. */
export function botBike(i: number): { bike: BikeId; frame: number } {
  const kind = i % BIKES.length;
  return { bike: BIKES[(kind * 3 + 1) % BIKES.length].id, frame: PAINT[(kind * 3 + Math.floor(i / BIKES.length) * 7) % PAINT.length] };
}

/** Whether a simulated rider is down on the aero bars: at speed on gentle roads, sitting up for climbs and steep descents. */
export function ridesTucked(already: boolean, speed: number, grade: number): boolean {
  return already ? speed > 6.5 && grade < 0.045 && grade > -0.06 : speed > 8 && grade < 0.025 && grade > -0.04;
}
