import { h } from './dom';

/** Shows a dialog over the page. It is gone for good once it closes. */
export function openDialog(props: Record<string, unknown>, ...content: (Node | string | null)[]): HTMLDialogElement {
  const d = h('dialog', props, ...content);
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

export function notice(text: string): void {
  const d = openDialog({}, h('p', {}, text), h('button', { class: 'primary', onClick: () => d.close() }, 'OK'));
}

export function confirmDelete(text: string, label: string, act: () => Promise<void>, keep = 'Keep it'): void {
  const d = openDialog({}, h('p', {}, text), h('div', { class: 'row' },
    h('button', { onClick: () => d.close() }, keep),
    h('button', { class: 'danger', onClick: () => { d.close(); void act(); } }, label)));
}
