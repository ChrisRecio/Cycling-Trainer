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
] as const;
export type BikeId = (typeof BIKES)[number]['id'];

const PAINT = [0xd9dcde, 0x9e1b22, 0x1c3f66, 0x24282d, 0x2f6a4a, 0xc9661f, 0x5a3f86, 0x1f7f86, 0xb99a1f, 0x7b8087];

/** No two of the simulated riders in a ride get the same shape in the same colour. */
export function botBike(i: number): { bike: BikeId; frame: number } {
  const kind = i % BIKES.length;
  return { bike: BIKES[(kind * 3 + 1) % BIKES.length].id, frame: PAINT[(kind * 3 + Math.floor(i / BIKES.length) * 7) % PAINT.length] };
}
