



/** What the pages for a course and for connected roads have in common. */
export interface RideParts {
  list: HTMLElement;
  /** Options that rarely change, folded away. `on` names those that are in use, so none works unseen. */
  more(on: (string | false)[], ...fields: (HTMLElement | null)[]): HTMLElement;
}
