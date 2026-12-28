import { RIDE_NUMBERS, type Settings, type UpdateStatus } from '../../shared/api';
import { CUES } from '../../shared/cues';
import { VOLUMES } from '../../shared/sounds';
import { notice } from '../ui/dialogs';
import { checkField, h, numberField, percentField, selectField } from '../ui/dom';
import { garminPanel } from '../ui/garmin';
import { remotePanel } from '../ui/remote';
import { RiderPreview } from '../ui/riderPreview';
import { localVoices, pickVoice, Voice } from '../ui/voice';
import type { App, Page } from './app';
import { bodyFields } from './bodyFields';
import { lookFields } from './look';
import { pictureText } from './results';

const group = (title: string, ...fields: HTMLElement[]) => h('section', { class: 'panel settings-form' }, h('h2', {}, title), ...fields);
const note = (text: string) => h('span', { class: 'small' }, text);
/** The list with `id` in it or not. */
const toggled = <T>(list: T[], id: T, on: boolean): T[] => [...list.filter((x) => x !== id), ...(on ? [id] : [])];

/** The Settings tab. Fields save themselves, and read the settings again so that quick changes do not undo each other. */
export class SettingsPage implements Page {
  private readonly preview = new RiderPreview();
  /** Kept through redraws while the updater reports its progress. */
  private typedKey = '';

  constructor(private readonly app: App) {}

  leave(): void { this.preview.close(); }

  view(): HTMLElement {
    const { app } = this;
    return h('div', { class: 'settings-layout' },
      h('div', {}, group('You and your bike', ...bodyFields(app)), this.trainerGroup(), this.numbersGroup()),
      h('div', {}, group('Your look in the ride', ...lookFields(app, this.preview)), remotePanel()),
      h('div', {}, this.soundGroup(), this.voiceGroup(), this.pictureGroup(), garminPanel(), this.updateGroup()));
  }

  private trainerGroup(): HTMLElement {
    const { settings, save } = this.app;
    return group('Trainer and speed',
      h('div', {}, percentField('Hill strength on the trainer', settings.trainerFeel, (v) => void save({ trainerFeel: v })),
        note('Keep this at 100% to match outdoors. Lower it for easier gearing on steep climbs. '
          + 'Your speed on screen always uses the real hill. You can also change it when you pause a ride.')),
      h('div', {}, numberField('Air drag (CdA, m²)', settings.cda, 0.15, 0.7, (v) => void save({ cda: v }), 0.005),
        note('About 0.32 with hands on the hoods and 0.25 on aero bars. This matters most on flat roads.')),
      h('div', {}, numberField('Rolling resistance (Crr)', settings.crr, 0.002, 0.012, (v) => void save({ crr: v }), 0.0005),
        note('About 0.005 for road tyres on ordinary asphalt and 0.004 on very smooth roads.')),
      checkField('Draft behind simulated riders, which makes you faster for the same power', settings.drafting,
        (drafting) => void save({ drafting })));
  }

  private numbersGroup(): HTMLElement {
    const { app } = this;
    return group('Numbers on the ride screen', note('Your watts always show.'),
      h('div', { class: 'numbers' }, ...RIDE_NUMBERS.map(({ id, name }) => checkField(name, !app.settings.hidden.includes(id),
        (on) => void app.save({ hidden: toggled(app.settings.hidden, id, !on) })))));
  }

  private soundGroup(): HTMLElement {
    const { app } = this;
    const { settings, save } = app;
    return group('Sound',
      percentField('Everything', settings.loudness, (v) => void save({ loudness: v })),
      ...VOLUMES.map(({ id, name }) => percentField(name, settings.volumes[id],
        (v) => void save({ volumes: { ...app.settings.volumes, [id]: v } }))),
      checkField('Play a chime for segments and workout steps', settings.sound, (sound) => void save({ sound })));
  }

  /** The voice for spoken cues, with a button to hear it. */
  private voiceGroup(): HTMLElement {
    const { app } = this;
    const { voice } = app.settings;
    const set = (patch: Partial<Settings['voice']>) => void app.save({ voice: { ...app.settings.voice, ...patch } });
    const voices = localVoices();
    const now = pickVoice(voices, voice.name);
    const hear = () => new Voice({ ...app.settings.voice, off: [] }, app.settings.loudness)
      .say({ kind: 'climbs', text: 'Climb in 300 metres. 2.4 kilometres at 6 percent.' });
    return group('Voice',
      note(now ? 'Tells you what comes next, so you do not have to read it. Set the loudness to 0% for no voice.'
        : 'Windows has no English voice installed, so nothing is spoken. '
          + 'Add one in the Windows settings, under Time and language, Speech.'),
      percentField('Voice loudness', voice.loudness, (v) => set({ loudness: v })),
      ...(now ? [selectField('Speaker', voices.map((v) => ({ id: v.name, name: v.name })), now.name, (name) => set({ name }))] : []),
      ...CUES.map(({ id, name }) => checkField(name, !voice.off.includes(id),
        (on) => set({ off: toggled(app.settings.voice.off, id, !on) }))),
      ...(now ? [h('div', {}, h('button', { onClick: hear }, 'Hear the voice'))] : []));
  }

  private pictureGroup(): HTMLElement {
    const { rides, settings, save } = this.app;
    const last = rides.find((r) => r.picture)?.picture;
    const field = selectField<Settings['graphics']>('Graphics',
      [{ id: 'full', name: 'Full detail' }, { id: 'light', name: 'Lighter, for slower PCs' }],
      settings.graphics, (graphics) => void save({ graphics }));
    field.append(note('The ride draws less by itself when your graphics card gets too busy, and more again when it has room.'));
    if (last) field.append(note(`Last ride. ${pictureText(last)}`));
    return group('Picture', field,
      h('div', {}, h('button', { onClick: () => { window.api.showPhotos().catch(() => notice('The folder could not be opened.')); } },
        'Show my ride photos')),
      note('Press P during a ride to take one.'));
  }

  private updateGroup(): HTMLElement {
    const { update } = this.app;
    const askForKey = update.state === 'needsKey' || update.state === 'error';
    const key = h('input', { type: 'password', autocomplete: 'off', placeholder: 'github_pat_…', value: this.typedKey,
      onInput: () => { this.typedKey = key.value; } });
    const saveKey = () => {
      window.api.setUpdateKey(key.value).then(() => { this.typedKey = ''; }).catch((e: Error) =>
        notice(e.message.replace(/^.*?Error: /, '')));
    };
    return group(`Version ${window.api.version}`,
      h('p', { class: update.state === 'error' ? 'status lost' : 'status' }, updateText(update)),
      ...(askForKey ? [h('label', {}, 'GitHub key', key,
        note('Use a fine-grained key that can only read the Cycling-Trainer repository. It is stored encrypted on this PC.'))] : []),
      h('div', { class: 'row' },
        askForKey ? h('button', { class: 'primary', onClick: saveKey }, 'Save key') : null,
        update.state === 'ready' ? h('button', { class: 'primary', onClick: () => void window.api.installUpdate() }, 'Restart and update')
          : h('button', {
            disabled: ['off', 'checking', 'downloading'].includes(update.state), onClick: () => void window.api.checkForUpdate(),
          }, 'Check for updates')));
  }
}

function updateText(update: UpdateStatus): string {
  switch (update.state) {
    case 'off': return 'Updates work in the installed app.';
    case 'checking': return 'Looking for a newer version…';
    case 'latest': return 'This is the newest version.';
    case 'needsKey': return 'The downloads are private, so the app needs a GitHub key to see them.';
    case 'downloading': return `Downloading version ${update.version}…`;
    case 'ready': return `Version ${update.version} is ready.`;
    case 'error': return update.message;
  }
}
