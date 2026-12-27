import type { GarminStatus } from '../../shared/garmin';
import type { RideSummary } from '../../shared/rides';
import { h } from './dom';

let status: GarminStatus = { available: false, signedIn: false, auto: true, rides: {} };
/** Why the sign-in window did not open. */
let problem = '';
const shown = new Set<{ el: HTMLElement; draw: () => void }>();

export async function startGarmin(): Promise<void> {
  window.api.onGarmin((s) => {
    status = s;
    problem = '';
    redraw();
  });
  status = await window.api.garminStatus();
}

function redraw(): void {
  for (const v of shown) if (v.el.isConnected) v.draw(); else shown.delete(v);
}

/** A box that keeps itself up to date, so news from Garmin never redraws the page around it. */
function live(className: string, content: () => (Node | string | null)[]): HTMLElement {
  const el = h('div', { class: className });
  const draw = () => el.replaceChildren(...content().filter((c) => c !== null));
  draw();
  shown.add({ el, draw });
  return el;
}

const signIn = (label: string, main = false) => h('button', { class: main ? 'primary' : undefined, onClick: () => {
  window.api.garminSignIn().catch((e: Error) => {
    problem = e.message.replace(/^.*?Error: /, '');
    redraw();
  });
} }, label);

export function garminPanel(): HTMLElement {
  return live('panel settings-form', () => {
    const waiting = Object.values(status.rides).filter((r) => r.state === 'waiting').length;
    return [
      h('h2', {}, 'Garmin Connect'),
      h('p', { class: status.signedIn ? 'status live' : 'status' }, status.signedIn ? 'Signed in.' : 'Sign in once and your rides are sent to Garmin Connect after you save them.'),
      problem ? h('p', { class: 'status lost' }, problem) : null,
      waiting ? h('p', {}, `${waiting} ${waiting === 1 ? 'ride is' : 'rides are'} waiting to be sent.`) : null,
      status.signedIn ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: status.auto,
        onChange: (e: Event) => void window.api.garminAuto((e.target as HTMLInputElement).checked) }), 'Send each ride by itself') : null,
      h('div', { class: 'row' },
        status.signedIn ? h('button', { onClick: () => void window.api.garminSignOut() }, 'Sign out')
          : status.available ? signIn('Sign in to Garmin', true) : null,
        status.signedIn && waiting ? h('button', { onClick: () => void window.api.garminSendWaiting() }, 'Send now') : null),
      h('p', { class: 'small' }, 'You sign in on Garmin’s own page, in a separate Microsoft Edge window that closes by itself. Tick “Remember me” there to stay signed in. The app never sees your password. While a ride is being sent, Edge shows in the taskbar for a moment. Garmin offers no official upload for personal apps, so this can stop working if Garmin changes its website. Your FIT files always stay on this PC.'),
    ];
  });
}

/** Where one ride stands, with a way to send it. Try-outs are never sent. */
export function garminRide(ride: Pick<RideSummary, 'id' | 'demo'>, inTable = false): HTMLElement | null {
  if (ride.demo || !status.available) return null;
  return live(inTable ? 'garmin-cell' : 'garmin-ride', () => {
    const r = status.rides[ride.id];
    const send = (label: string) => h('button', { onClick: () => void window.api.garminSend(ride.id) }, label);
    if (r?.state === 'sent') return [h('span', { class: 'status live' }, inTable ? 'On Garmin' : 'Sent to Garmin Connect.')];
    if (r?.state === 'sending') return [h('span', { class: 'status' }, inTable ? 'Sending…' : 'Sending to Garmin Connect…')];
    const message = r && 'message' in r ? r.message : undefined;
    const button = status.signedIn ? send(message ? 'Try Garmin again' : 'Send to Garmin') : inTable ? null : signIn('Sign in to Garmin');
    if (inTable) return [button && message ? h('span', { title: message }, button) : button];
    return [
      h('span', { class: message || problem ? 'status lost' : 'status' }, problem ? problem : message ? `Not on Garmin Connect yet. ${message}`
        : status.signedIn ? 'Not on Garmin Connect yet.' : 'Sign in to send your rides to Garmin Connect, or import the FIT file at connect.garmin.com.'),
      button,
    ];
  });
}
