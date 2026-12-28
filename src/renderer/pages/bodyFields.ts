import type { Settings } from '../../shared/api';
import { FTP_RANGE } from '../../shared/workout';
import { numberField, selectField } from '../ui/dom';
import type { App } from './app';

const LB_PER_KG = 2.20462;

/** Weight, bike weight, FTP and units. */
export function bodyFields({ settings, save, render }: App): HTMLElement[] {
  const lb = settings.units === 'imperial';
  const k = lb ? LB_PER_KG : 1;
  const weight = (label: string, key: 'riderKg' | 'bikeKg', lo: number, hi: number) => numberField(
    `${label} (${lb ? 'lb' : 'kg'})`, Math.round(settings[key] * k * 10) / 10, Math.round(lo * k), Math.round(hi * k),
    (v) => void save({ [key]: v / k }), 0.1);
  return [
    weight('Your weight, dressed to ride', 'riderKg', 30, 200),
    weight('Bike weight, with bottles and bags', 'bikeKg', 4, 30),
    numberField('FTP, the watts you can hold for an hour', settings.ftp, FTP_RANGE.min, FTP_RANGE.max, (v) => void save({ ftp: v })),
    selectField<Settings['units']>('Units', [{ id: 'metric', name: 'Kilometres and kilograms' },
      { id: 'imperial', name: 'Miles and pounds' }],
      settings.units, (units) => void save({ units }).then(render)),
  ];
}
