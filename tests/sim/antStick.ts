/**
 * A pretend USB ANT+ stick, down to the bytes on the USB cable, with a trainer and a strap in range.
 *
 * Follows "ANT Message Protocol and Usage" (D00000652): commands are answered with a channel response, an
 * acknowledged message is answered only after the next radio slot (transfer completed or failed), a second one
 * meanwhile is refused (31), and so is one while the channel is searching (21).
 * ASSUMED: eight missed slots (2 s) send a channel back to searching, and a search finds its device at the next slot.
 */
import type { AntTransport } from '../../src/main/ant/stick';
import { AntParser, encodeAnt, ID } from '../../src/shared/antMessage';
import { Flux2, type Strap } from './flux2';

export const SLOT_MS = 250; // 8192/32768 s; the strap is close enough
const KEY = [0xb9, 0xa5, 0x21, 0xfb, 0xbd, 0x72, 0xc3, 0x45];
const OK = 0, RX_FAIL = 2, SENT = 5, NOT_SENT = 6, TO_SEARCH = 8, WRONG_STATE = 21, NO_ID = 24, BUSY = 31;
const MISSES = 8;
const PROFILES = { 17: 8192, 120: 8070 } as Record<number, number>;

interface Channel { state: 'assigned' | 'searching' | 'tracking'; id?: number[]; period: number; frequency: number; misses: number; sending: Uint8Array | null }

/** The radio around the stick. Shared by every stick plugged in one after another. */
export class Air {
  readonly trainer = new Flux2();
  strap: Strap | null = null;
  /** Nothing gets through. */
  blocked = false;
  /** Messages from the app that will still fail on the air, though the trainer's own arrive. */
  loseReplies = 0;
  stick: SimStick | null = null;
  unplugged = false;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor() {
    let slot = 0;
    this.timer = setInterval(() => {
      this.trainer.advance(0.05);
      this.strap?.advance(0.05);
      if (++slot % (SLOT_MS / 50) === 0) this.stick?.slot();
    }, 50);
  }
  stop(): void { clearInterval(this.timer); }

  /** What the app calls to open the stick. */
  open = async (): Promise<AntTransport> => {
    if (this.unplugged) throw new Error('No USB ANT+ stick found.');
    return (this.stick = new SimStick(this));
  };
  unplug(): void { this.unplugged = true; this.stick?.pull(); this.stick = null; }

  masters(): { type: number; id: number; page: () => Uint8Array; take: (p: Uint8Array) => void }[] {
    if (this.blocked) return [];
    const { trainer, strap } = this;
    return [
      ...(trainer.on ? [{ type: 17, id: trainer.id, page: () => trainer.page(), take: (p: Uint8Array) => trainer.take(p) }] : []),
      ...(strap?.on ? [{ type: 120, id: strap.id, page: () => strap.page(), take: () => {} }] : []),
    ];
  }
}

export class SimStick implements AntTransport {
  readonly driver = 'simulated';
  onData: (bytes: Uint8Array) => void = () => {};
  onLost: (reason: Error) => void = () => {};
  /** Error codes the app was given for its radio messages. */
  readonly refused: number[] = [];
  private readonly parser = new AntParser();
  private channels = new Map<number, Channel>();
  private key = false;
  private scan = false;
  private extended = false;
  private resetting = false;
  private open = true;
  private chunk = 0;

  constructor(private readonly air: Air) {}

  async write(bytes: Uint8Array): Promise<void> {
    if (!this.open) throw new Error('The ANT+ stick is closed.');
    for (const m of this.parser.push(bytes)) setTimeout(() => this.command(m.id, m.data), 1);
  }
  async close(): Promise<void> { this.open = false; if (this.air.stick === this) this.air.stick = null; }
  pull(): void { this.open = false; this.onLost(new Error('The ANT+ stick was unplugged.')); }

  /** USB hands bytes over in pieces that do not match the messages. */
  private send(id: number, data: ArrayLike<number>): void {
    if (!this.open) return;
    const bytes = encodeAnt(id, data);
    const cut = this.chunk++ % bytes.length;
    if (cut) this.onData(bytes.subarray(0, cut));
    this.onData(bytes.subarray(cut));
  }
  private event(channel: number, code: number): void { this.send(ID.event, [channel, 1, code]); }

  private command(id: number, d: Uint8Array): void {
    if (this.resetting) return; // it hears nothing while it starts
    if (id === ID.reset) {
      this.channels.clear();
      this.key = this.scan = this.extended = false;
      this.resetting = true;
      setTimeout(() => { this.resetting = false; this.send(ID.startup, [0]); }, 20);
      return;
    }
    const n = d[0];
    const c = this.channels.get(n);
    if (id === ID.acknowledged) {
      const code = !c || c.state !== 'tracking' ? WRONG_STATE : c.sending ? BUSY : OK;
      if (code !== OK) { this.refused.push(code); this.send(ID.event, [n, id, code]); } else c!.sending = d.slice(1, 9);
      return;
    }
    this.send(ID.event, [n, id, this.configure(id, n, d, c)]);
  }

  private configure(id: number, n: number, d: Uint8Array, c: Channel | undefined): number {
    if (id === ID.networkKey) { this.key = KEY.every((k, i) => d[i + 1] === k); return OK; }
    if (id === ID.extended) { this.extended = d[1] === 1; return OK; }
    if (id === ID.assign) {
      if (c || d[1] !== 0) return WRONG_STATE; // only listening channels are pretended
      this.channels.set(n, { state: 'assigned', period: 8192, frequency: 66, misses: 0, sending: null });
      return OK;
    }
    if (!c) return WRONG_STATE;
    if (id === ID.channelId) c.id = [...d.subarray(1, 5)];
    else if (id === ID.period) c.period = d[1] | (d[2] << 8);
    else if (id === ID.frequency) c.frequency = d[1];
    else if (id === ID.searchTimeout) { /* 255 searches for ever */ if (d[1] !== 255) return WRONG_STATE; }
    else if (id === ID.open || id === ID.openScan) {
      if (!c.id) return NO_ID;
      if (c.state !== 'assigned') return WRONG_STATE;
      if (id === ID.openScan) this.scan = true;
      c.state = 'searching';
    } else return 40;
    return OK;
  }

  /** One radio slot. */
  slot(): void {
    const masters = this.air.masters();
    if (this.scan) {
      const c = this.channels.get(0)!;
      if (this.key && c.frequency === 57) {
        for (const m of masters) this.send(ID.broadcast, [0, ...m.page(), ...(this.extended ? [0x80, m.id & 0xff, m.id >> 8, m.type, 5] : [])]);
      }
      return;
    }
    for (const [n, c] of this.channels) {
      if (c.state === 'assigned') continue;
      const [idLow, idHigh, type] = c.id!;
      const m = this.key && c.frequency === 57 && c.period === PROFILES[type]
        ? masters.find((x) => x.type === type && (x.id & 0xffff) === (idLow | (idHigh << 8))) : undefined;
      if (m) {
        c.state = 'tracking';
        c.misses = 0;
        this.send(ID.broadcast, [n, ...m.page()]);
        this.finish(n, c, m.take);
      } else if (c.state === 'tracking') {
        this.event(n, RX_FAIL);
        this.finish(n, c, null);
        if (++c.misses >= MISSES) { c.state = 'searching'; this.event(n, TO_SEARCH); }
      }
    }
  }

  private finish(n: number, c: Channel, take: ((p: Uint8Array) => void) | null): void {
    const page = c.sending;
    if (!page) return;
    c.sending = null;
    const lost = !take || (this.air.loseReplies > 0 && this.air.loseReplies-- > 0);
    if (!lost) take(page);
    this.event(n, lost ? NOT_SENT : SENT);
  }
}
