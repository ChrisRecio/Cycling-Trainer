import type { Settings } from '../../shared/api';
import { h, percentField } from '../ui/dom';

export interface PauseMenuOptions {
  settings: Settings;
  resume: () => void;
  end: () => void;
  endTest: () => void;
  change: (patch: Partial<Settings>) => void;
}

/** What shows while the ride is paused: how to go on, the settings worth changing mid-ride, and the keys. */
export class PauseMenu {
  readonly el: HTMLElement;
  private readonly keys = h('ul', { class: 'keys' });
  private readonly endTest: HTMLElement;
  private readonly feel: HTMLElement;

  constructor({ settings, resume, end, endTest, change }: PauseMenuOptions) {
    this.endTest = h('button', { hidden: true, onClick: endTest }, 'I am done, work out my FTP');
    this.feel = percentField('Hill strength on the trainer', settings.trainerFeel, (v) => change({ trainerFeel: v }));
    this.el = h('div', { class: 'pause', hidden: true },
      h('div', { class: 'panel' },
        h('h2', {}, 'Paused'),
        h('button', { class: 'primary', onClick: resume }, 'Keep riding'),
        this.endTest,
        h('button', { onClick: end }, 'End and save ride'),
        this.feel,
        percentField('Sound', settings.loudness, (v) => change({ loudness: v })),
        percentField('Voice', settings.voice.loudness, (v) => change({ voice: { ...settings.voice, loudness: v } })),
        this.keys));
  }

  show(o: { inRamp: boolean; hills: boolean; keys: [string, string][] }): void {
    this.el.hidden = false;
    this.endTest.hidden = !o.inRamp;
    this.feel.hidden = !o.hills;
    this.keys.replaceChildren(...o.keys.map(([k, what]) => h('li', {}, h('b', {}, k), ` ${what}`)));
    this.el.querySelector('button')?.focus();
  }

  hide(): void { this.el.hidden = true; }
}
