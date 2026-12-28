import { Roads } from '../../shared/roads';
import { notice } from '../ui/dialogs';
import { h } from '../ui/dom';
import { RouteMap } from '../ui/routeMap';
import type { App, Page } from './app';
import { CourseList } from './courseList';
import { coursePage } from './coursePage';
import type { RideParts } from './rideParts';
import { roadsPage } from './roadsPage';

/** The Ride tab: the routes, and the page of the chosen one. */
export class RidePage implements Page {
  /** The options that rarely change are unfolded. */
  private moreOpen = false;
  private drawing: RouteMap | null = null;
  private readonly list: CourseList;

  constructor(private readonly app: App) {
    this.list = new CourseList(app, { draw: () => this.drawRoute(), importGpx: () => void this.importGpx() });
  }

  view(): HTMLElement {
    if (this.drawing) return this.drawing.el;
    const c = this.app.course;
    const parts: RideParts = { list: this.list.view(c), more: (on, ...fields) => this.moreOptions(on, ...fields) };
    return c instanceof Roads ? roadsPage(this.app, c, parts) : coursePage(this.app, c, parts);
  }

  private moreOptions(on: (string | false)[], ...fields: (HTMLElement | null)[]): HTMLElement {
    const used = on.filter(Boolean).join(', ');
    const el = h('details', { class: 'more', open: this.moreOpen, onToggle: () => { this.moreOpen = el.open; } },
      h('summary', {}, h('strong', {}, 'More options'), used ? h('span', {}, `In use: ${used}`) : null),
      h('div', { class: 'options' }, ...fields));
    return el;
  }

  /** Shows a route that was just added, whatever the list was narrowed to. */
  private async showNewRoute(id: string): Promise<void> {
    const { app } = this;
    await app.loadCourses();
    const c = app.courses.find((x) => x.file.id === id);
    if (c) {
      this.list.showAll();
      app.choice.select(c);
      void app.save({ courseId: c.file.id });
    }
    this.closeMap();
    document.querySelector('.course-list .on')?.scrollIntoView({ block: 'nearest' });
  }

  private closeMap(): void {
    this.drawing?.close();
    this.drawing = null;
    this.app.render();
  }

  /** Opens the map near the route on screen. */
  private drawRoute(): void {
    const [lon, lat] = this.app.course.file.points[0];
    this.drawing = new RouteMap({ at: [lon, lat], onClose: () => this.closeMap(), onSaved: ({ id }) => this.showNewRoute(id) });
    this.app.render();
  }

  private async importGpx(): Promise<void> {
    const r = await window.api.importGpx();
    if (r.error) notice(r.error);
    if (r.course) await this.showNewRoute(r.course.id);
  }
}
