import { expect, it } from 'vitest';
import { PowerLock } from '../src/shared/powerHold';

const riding = { power: 200, cadence: 90 };

it('locks the power being ridden, changes it in steps and lets go', () => {
  const lock = new PowerLock();
  lock.tick(10, riding);
  expect(lock.command).toBeNull();
  lock.toggle(203, 140);
  expect(lock.command).toEqual({ watts: 205 });
  lock.change(5); lock.change(5);
  expect(lock.command).toEqual({ watts: 215 });
  lock.change(-1000);
  expect(lock.watts).toBe(50);
  lock.toggle(0, 140);
  lock.change(5);
  expect(lock.command).toBeNull();
});

it('starts from a sensible power when not pedalling, and eases in after a stop', () => {
  const lock = new PowerLock();
  lock.toggle(0, 141);
  expect(lock.watts).toBe(140);
  lock.tick(1, { power: 0, cadence: 0 });
  expect(lock.command).toEqual({ watts: 70 });
  lock.tick(3, riding);
  expect(lock.command).toEqual({ watts: 105 });
  lock.tick(4, riding);
  expect(lock.command).toEqual({ watts: 140 });
});
