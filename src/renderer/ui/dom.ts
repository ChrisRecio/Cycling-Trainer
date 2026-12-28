type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Small element builder. Text children are always inserted as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'value' || k === 'checked') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag: string, props: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

const KM_PER_MI = 1.609344;
let imperial = false;
export function setUnits(units: 'metric' | 'imperial'): void { imperial = units === 'imperial'; }

const tens = (v: number) => (Math.abs(v) < 100 ? Math.round(v) : Math.round(v / 10) * 10);

export const fmt = {
  distUnit: () => (imperial ? 'mi' : 'km'),
  speedUnit: () => (imperial ? 'mph' : 'km/h'),
  dist: (m: number, digits = 1) => (m / 1000 / (imperial ? KM_PER_MI : 1)).toFixed(digits),
  distU: (m: number, digits = 1) => `${fmt.dist(m, digits)} ${fmt.distUnit()}`,
  near: (m: number) => (Math.abs(m) >= 950 ? fmt.distU(m) : imperial ? `${tens(m * 3.28084)} ft` : `${tens(m)} m`),
  speed: (ms: number) => ((ms * 3.6) / (imperial ? KM_PER_MI : 1)).toFixed(1),
  height: (m: number) => (imperial ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`),
  pct: (f: number) => `${(f * 100).toFixed(1).replace('-0.0', '0.0').replace('-', '−')}%`,
  time(s: number): string {
    const t = Math.max(0, Math.round(s));
    const hh = Math.floor(t / 3600);
    const mm = Math.floor((t % 3600) / 60);
    const ss = String(t % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  },
  /** A length of time to plan by: "40 min", "2 h 5 min". */
  about(s: number): string {
    const m = Math.max(1, Math.round(s / 60));
    return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  },
  /** 1st, 2nd, 3rd, 11th. */
  place: (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`,
  gap: (s: number) => `${s >= 0 ? '+' : '−'}${fmt.time(Math.abs(s))}`,
  date: (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
};

export function numberInput(value: number, min: number, max: number, onChange: (v: number) => void, props: Props = {}): HTMLInputElement {
  const input = h('input', { type: 'number', min, max, step: 1, value: String(value), ...props, onChange: () => {
    const v = Math.min(max, Math.max(min, Number(input.value) || min));
    input.value = String(v);
    onChange(v);
  } });
  return input;
}

export function numberField(label: string, value: number, min: number, max: number, onChange: (v: number) => void, step = 1): HTMLElement {
  return h('label', {}, label, numberInput(value, min, max, onChange, { step }));
}

/** A slider that shows its value as a percentage while it moves. */
export function percentField(name: string, value: number, set: (v: number) => void): HTMLElement {
  const shown = h('span', { class: 'percent' }, `${Math.round(value * 100)}%`);
  return h('label', {}, h('span', {}, `${name} `, shown), h('input', {
    type: 'range', min: 0, max: 100, step: 5, value: Math.round(value * 100),
    onInput: (e: Event) => { shown.textContent = `${(e.target as HTMLInputElement).value}%`; },
    onChange: (e: Event) => set(Number((e.target as HTMLInputElement).value) / 100),
  }));
}

/** Boxes that keep themselves up to date with `redraw`, so their news never redraws the page around them. */
export function views() {
  const shown = new Set<{ el: HTMLElement; draw: () => void }>();
  return {
    redraw: () => { for (const v of shown) if (v.el.isConnected) v.draw(); else shown.delete(v); },
    live: (className: string, content: () => (Node | string | null)[]): HTMLElement => {
      const el = h('div', { class: className });
      const draw = () => el.replaceChildren(...content().filter((c) => c !== null));
      draw();
      shown.add({ el, draw });
      return el;
    },
  };
}

/** A labelled list to choose one of. */
export function selectField<T extends string>(
  label: string, options: readonly { id: T; name: string }[], now: T, set: (id: T) => void, props: Props = {},
): HTMLElement {
  return h('label', {}, label, h('select', { ...props, onChange: (e: Event) => set((e.target as HTMLSelectElement).value as T) },
    ...options.map((o) => h('option', { value: o.id, selected: o.id === now }, o.name))));
}

/** A box to tick, with its text beside it. */
export function checkField(label: string, now: boolean, set: (on: boolean) => void): HTMLElement {
  return h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: now, onChange: (e: Event) => set((e.target as HTMLInputElement).checked) }), label);
}

/** The head of a table, one title for each column. */
export const tableHead = (...titles: string[]): HTMLElement => h('thead', {}, h('tr', {}, ...titles.map((t) => h('th', {}, t))));
