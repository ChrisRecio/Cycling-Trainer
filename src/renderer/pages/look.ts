import type { Settings } from '../../shared/api';
import { type BikeId, BIKES } from '../../shared/bikes';
import { HAIRS, HELMETS, JERSEYS, type RiderLook, SKINS } from '../../shared/riderLook';
import { h, selectField } from '../ui/dom';
import { RiderPreview } from '../ui/riderPreview';
import type { App } from './app';

/** Your rider and bike, with a picture that follows every choice. */
export function lookFields(app: App, preview: RiderPreview): HTMLElement[] {
  const redraw = () => { preview.show(app.settings).catch(() => { preview.el.hidden = true; }); };
  const keep = (patch: Partial<Settings>) => {
    void app.save(patch);
    redraw();
  };
  const wear = (patch: Partial<RiderLook>) => keep({ look: { ...app.settings.look, ...patch } });
  const color = (label: string, value: string, set: (v: string) => void) =>
    h('label', {}, label, h('input', { type: 'color', value, onChange: (e: Event) => set((e.target as HTMLInputElement).value) }));
  const { settings } = app;
  const { look } = settings;
  redraw();
  return [
    preview.el,
    h('div', { class: 'look' },
      selectField('Jersey', JERSEYS, look.jersey, (jersey) => wear({ jersey })),
      selectField('Helmet', HELMETS, look.helmet, (helmet) => wear({ helmet })),
      color('Jersey colour', look.jerseyColor, (jerseyColor) => wear({ jerseyColor })),
      color('Second jersey colour', look.trimColor, (trimColor) => wear({ trimColor })),
      color('Helmet colour', look.helmetColor, (helmetColor) => wear({ helmetColor })),
      color('Bike colour', settings.bikeColor, (bikeColor) => keep({ bikeColor })),
      selectField<RiderLook['body']>('Rider', [{ id: 'm', name: 'Man' }, { id: 'f', name: 'Woman' }], look.body, (body) => wear({ body })),
      selectField('Skin', SKINS, look.skin, (skin) => wear({ skin })),
      selectField('Hair', HAIRS, look.hair, (hair) => wear({ hair }))),
    selectField<BikeId>('Your bike in the ride', BIKES, settings.bike, (bike) => keep({ bike })),
    h('span', { class: 'small' }, 'These change the look only, not your speed.'),
  ];
}
