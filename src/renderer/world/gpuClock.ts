/** Times the graphics card itself, which the processor's clock cannot see. Not every card or driver allows it. */

interface TimerQuery { readonly TIME_ELAPSED_EXT: number; readonly GPU_DISJOINT_EXT: number }

const WAITING = 6; // frames that may be on their way at once

export class GpuClock {
  private readonly ext: TimerQuery | null;
  private readonly waiting: WebGLQuery[] = [];
  private spare: WebGLQuery[] = [];
  private open = false;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQuery | null;
  }

  get works(): boolean { return !!this.ext; }

  begin(): void {
    if (!this.ext || this.open || this.waiting.length >= WAITING) return;
    const q = this.spare.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.waiting.push(q);
    this.open = true;
  }

  end(): void {
    if (!this.ext || !this.open) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.open = false;
  }

  /** Milliseconds the card spent on each frame that has been finished since the last call. */
  read(): number[] {
    const { gl, ext } = this;
    if (!ext) return [];
    const upset = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean; // the card changed speed, so its times mean nothing
    const out: number[] = [];
    while (this.waiting.length > (this.open ? 1 : 0) && gl.getQueryParameter(this.waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.waiting.shift()!;
      if (!upset) out.push((gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6);
      this.spare.push(q);
    }
    return out;
  }

  dispose(): void {
    for (const q of [...this.waiting, ...this.spare]) this.gl.deleteQuery(q);
    this.spare = [];
    this.waiting.length = 0;
  }
}
