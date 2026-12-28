/** The page a paired phone opens. It asks the PC once a second what the ride is doing. */
import type { RemoteCommand, RemoteState } from '../shared/remote';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const KEY = 'cycling-trainer-key';
let shownButtons = '';

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
let key = read();
function keep(k: string | null): void {
  key = k;
  try { if (k) localStorage.setItem(KEY, k); else localStorage.removeItem(KEY); } catch { /* private window: pair again next time */ }
}

function news(text: string): void {
  $('news').textContent = text;
  $('news').hidden = !text;
}

function view(id: 'pair' | 'idle' | 'ride' | null): void {
  for (const v of ['pair', 'idle', 'ride']) $(v).hidden = v !== id;
}

async function ask<T>(path: string, data?: object): Promise<T> {
  const r = await fetch(path, {
    method: data ? 'POST' : 'GET', signal: AbortSignal.timeout(4000),
    headers: { ...(data && { 'Content-Type': 'application/json' }), ...(key && { Authorization: `Bearer ${key}` }) },
    ...(data && { body: JSON.stringify(data) }),
  });
  const answer = await r.json() as T & { error?: string };
  if (r.ok) return answer;
  if (r.status === 401) { keep(null); view('pair'); }
  throw Object.assign(new Error(answer.error), { status: r.status });
}

const label = (c: RemoteCommand, s: RemoteState): string => ({
  pause: 'Pause', resume: 'Keep riding', end: 'End ride', harder: 'Harder +', easier: 'Easier −', skip: 'Skip step',
    minute: 'One more minute',
  hold: s.holding ? 'Trainer hold: on' : 'Trainer hold: off', lock: s.holding ? 'Back to the hills' : 'Hold this power',
  camera: 'Camera', photo: 'Photo', tuck: s.tucked ? 'Sit up' : 'Aero bars', rejoin: 'Bring group back', turn: 'Turn around',
  left: `← ${s.junction?.left ?? 'Left'}`, right: `${s.junction?.right ?? 'Right'} →`,
})[c];

function draw(s: RemoteState | null): void {
  if (!s) { $('sure').hidden = true; view('idle'); return; }
  view('ride');
  for (const k of ['watts', 'heart', 'cadence', 'speed', 'grade', 'left', 'time'] as const) $(k).textContent = s[k];
  $('goal').hidden = !s.goal;
  if (s.goal) for (const k of ['title', 'value', 'detail'] as const) $(`goal-${k}`).textContent = s.goal[k];
  if (!s.can.includes('end')) $('sure').hidden = true;
  // Replaced only when they change, so a press is never lost under the finger.
  const buttons = JSON.stringify(s.can.map((c) => [c, label(c, s)]));
  if (buttons === shownButtons) return;
  shownButtons = buttons;
  $('buttons').replaceChildren(...s.can.map((c) => {
    const b = document.createElement('button');
    b.textContent = label(c, s);
    b.className = c === 'pause' || c === 'resume' ? 'main wide' : '';
    b.addEventListener('click', () => { if (c === 'end') { $('sure').hidden = false; $('no').focus(); } else void send(c); });
    return b;
  }));
}

async function send(command: RemoteCommand): Promise<void> {
  navigator.vibrate?.(30);
  try { await ask('/command', { command }); } catch (e) {
    if ((e as { status?: number }).status !== 409) news('That did not reach your PC. Try again.');
  }
}

async function look(): Promise<void> {
  if (!key) { view('pair'); return; }
  try {
    draw((await ask<{ ride: RemoteState | null }>('/state')).ride);
    news('');
  } catch (e) {
    if (key && !(e as { status?: number }).status) news('Your PC does not answer. Check that the app is open and this phone is on the same Wi-Fi.');
  }
}

async function pair(code: string): Promise<void> {
  try {
    keep((await ask<{ key: string }>('/pair', { code })).key);
    news('');
    await look();
  } catch (e) {
    news((e as { status?: number }).status ? (e as Error).message : 'Your PC does not answer.');
  }
}

$('yes').addEventListener('click', () => { $('sure').hidden = true; void send('end'); });
$('no').addEventListener('click', () => { $('sure').hidden = true; });
$('pair').addEventListener('submit', (e) => { e.preventDefault(); void pair($<HTMLInputElement>('code').value); });

// The square code in the app holds the number too, so scanning it pairs without typing.
const scanned = /^#(\d{6})$/.exec(location.hash)?.[1];
history.replaceState(null, '', '/');
if (scanned && key) await look(); // forgets a key that the app has removed
if (scanned && !key) await pair(scanned);
for (;;) {
  if (!document.hidden) await look();
  await new Promise((r) => { setTimeout(r, 1000); });
}
