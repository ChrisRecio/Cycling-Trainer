import qrcode from 'qrcode-generator';
import type { RemoteStatus } from '../../shared/remote';
import { h, views } from './dom';

let status: RemoteStatus = { on: false, urls: [], code: null, phones: [], problem: '' };
const { live, redraw } = views();

export async function startRemote(): Promise<void> {
  window.api.onRemoteStatus((s) => { status = s; redraw(); });
  status = await window.api.remoteStatus();
}

/** A square code for the phone's camera. */
function square(text: string): SVGSVGElement {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`); // with the empty edge that cameras need
  svg.setAttribute('class', 'square-code');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Code to scan with your phone');
  const dark = document.createElementNS(NS, 'path');
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  dark.setAttribute('d', d);
  svg.append(dark);
  return svg;
}

export function remotePanel(): HTMLElement {
  return live('panel settings-form', () => {
    const { on, urls, code, phones, problem } = status;
    return [
      h('h2', {}, 'Phone remote'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on,
        onChange: (e: Event) => void window.api.remoteSet((e.target as HTMLInputElement).checked) }), 'Let a paired phone steer the ride'),
      problem ? h('p', { class: 'status lost' }, problem) : null,
      on && !problem && !urls.length ? h('p', { class: 'status lost' }, 'This PC is not on a home network.') : null,
      on && code && urls.length ? h('div', { class: 'pairing' }, square(`${urls[0]}/#${code}`),
        h('div', {}, h('p', {}, 'Scan this with your phone’s camera, or open'), h('b', {}, urls[0].replace('http://', '')),
          h('p', {}, 'and type'), h('b', { class: 'code' }, code))) : null,
      ...(on ? phones.map((p) => h('div', { class: 'row phone' }, h('span', {}, p.name),
        h('button', { 'aria-label': `Remove ${p.name}`, onClick: () => void window.api.remoteForget(p.id) }, 'Remove'))) : []),
      on && urls.length ? h('button', { class: phones.length || code ? undefined : 'primary',
        onClick: () => void window.api.remotePair(!code) }, code ? 'Stop pairing' : 'Pair a phone') : null,
      h('p', { class: 'small' },
        on ? 'Your phone has to be on the same Wi-Fi. If its page does not open, allow Cycling Trainer on private networks in Windows Firewall. Use this on your own network only: what is sent between the phone and this PC is not encrypted.'
        : 'Pause, change the watts, skip a step or end the ride from your phone, on your own Wi-Fi.'),
    ];
  });
}
