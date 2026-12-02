import http from 'node:http';
import { IRIS_ACTIVE, IRIS_API_KEY, isIrisTier, type IrisTierId } from '../../../shared/iris';
import type { Backend, BackendHandle } from './runtime';

/**
 * The local inference router: one OpenAI-compatible endpoint on 127.0.0.1, with a process
 * per loaded tier behind it. `iris-active` follows the tier chosen in LitheOS.
 *
 * One model is in memory at a time, except with split residency, where Iris1B stays in main
 * memory beside a bigger tier on the graphics card.
 *
 * It serves inference only. None of Iris's tools can be reached through it: a coding
 * assistant in an editor can't change the system.
 */

export interface RouterOptions {
  port: number;
  backend: Backend;
  modelPath: (tier: IrisTierId) => string | null;
  installed: () => IrisTierId[];
  selected: () => IrisTierId | '';
  /** Iris1B may stay in main memory while another tier is loaded. */
  split: () => boolean;
  /** A dedicated graphics card is there and wanted. */
  gpu: () => boolean;
  context: () => number;
  /** Unload after this long without requests (0: never). */
  idleMs: () => number;
  onChange?: () => void;
}

interface Slot {
  tier: IrisTierId;
  pinned: boolean;
  handle: Promise<BackendHandle>;
  /** Resolves once the model answers. */
  ready: Promise<BackendHandle>;
  loaded: boolean;
  inflight: number;
  idle: NodeJS.Timeout | null;
  dead: boolean;
}

export class RouterError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const MAX_BODY = 16 * 1024 * 1024;
/** What may be asked of a model. */
const FORWARDED = new Set(['/v1/chat/completions', '/v1/completions']);

export class IrisRouter {
  private server: http.Server | null = null;
  private slots = new Map<IrisTierId, Slot>();
  private queue: Promise<unknown> = Promise.resolve();
  private suspended = false;
  /** Raised by close(): a load queued before it must not start afterwards. */
  private epoch = 0;
  private resume: IrisTierId | null = null;
  lastError: string | null = null;

  constructor(private o: RouterOptions) {}

  get listening(): boolean {
    return !!this.server?.listening;
  }
  get port(): number {
    const a = this.server?.address();
    return a && typeof a === 'object' ? a.port : this.o.port;
  }
  get isSuspended(): boolean {
    return this.suspended;
  }
  loaded(): IrisTierId[] {
    return [...this.slots.values()].filter((s) => s.loaded).map((s) => s.tier);
  }
  loading(): IrisTierId | null {
    return [...this.slots.values()].find((s) => !s.loaded)?.tier ?? null;
  }

  /** False: something else already has the port (Ollama uses the same one). */
  listen(): Promise<boolean> {
    if (this.server) return Promise.resolve(this.listening);
    const server = http.createServer((req, res) => void this.serve(req, res));
    this.server = server;
    return new Promise((resolve) => {
      server.once('error', (e) => {
        this.server = null;
        this.lastError = e.message;
        console.error('[iris] cannot listen on', this.o.port, e.message);
        resolve(false);
      });
      server.listen(this.o.port, '127.0.0.1', () => resolve(true));
    });
  }

  /** Stops serving and frees every model. */
  async close(): Promise<void> {
    this.epoch += 1;
    const server = this.server;
    this.server = null;
    this.resume = null;
    this.suspended = false;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
    await this.unloadAll();
  }

  private changed(): void {
    this.o.onChange?.();
  }

  private async drop(slot: Slot): Promise<void> {
    if (slot.dead) return;
    slot.dead = true;
    if (slot.idle) clearTimeout(slot.idle);
    if (this.slots.get(slot.tier) === slot) this.slots.delete(slot.tier);
    this.changed();
    await slot.handle.then((h) => h.stop()).catch(() => undefined);
  }

  async unload(tier: IrisTierId): Promise<void> {
    const s = this.slots.get(tier);
    if (s) await this.drop(s);
  }

  /**
   * Everything out of memory, and nothing to bring back after a game. `graceful`: answers being
   * written finish first (the window was closed, not "stop now").
   */
  async unloadAll(graceful = false): Promise<void> {
    if (graceful) await this.settle([...this.slots.values()]);
    this.resume = null;
    await Promise.all([...this.slots.values()].map((s) => this.drop(s)));
  }

  private pins(tier: IrisTierId): boolean {
    return tier === 'iris-1b' && this.o.split() && this.o.installed().length > 1;
  }

  private armIdle(slot: Slot): void {
    if (slot.idle) clearTimeout(slot.idle);
    slot.idle = null;
    const ms = this.o.idleMs();
    if (ms > 0 && !slot.inflight && !slot.dead) slot.idle = setTimeout(() => void this.drop(slot), ms);
  }

  /** Waits for answers being written, so a model isn't pulled from under them. */
  private async settle(slots: Slot[]): Promise<void> {
    const until = Date.now() + 120_000;
    while (slots.some((s) => !s.dead && s.inflight > 0) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  }

  /**
   * The slot of `tier`, loading it if needed. `now`: the user chose it, so others are
   * unloaded at once; a request from elsewhere waits for their answers to finish.
   */
  private slot(tier: IrisTierId, now: boolean): Promise<Slot> {
    const asked = this.epoch;
    const run = this.queue.then(async () => {
      const pinned = this.pins(tier);
      if (this.suspended && !pinned) throw new RouterError(503, 'gaming', 'Iris is paused while a game is running');
      const held = this.slots.get(tier);
      if (held && held.pinned === pinned && !now) return held;
      const others = [...this.slots.values()].filter((s) => s.tier !== tier && !s.pinned && !pinned);
      if (!now) await this.settle(others);
      // the old one is gone before the new one starts: two never share the graphics memory
      await Promise.all(others.map((s) => this.drop(s)));
      if (held && !held.dead && held.pinned === pinned) return held;
      if (held) await this.drop(held);
      // a game may have started, or Iris been turned off, while the others were leaving
      if (this.suspended && !pinned) throw new RouterError(503, 'gaming', 'Iris is paused while a game is running');
      if (asked !== this.epoch) throw new RouterError(503, 'stopped', 'Iris was turned off');
      const modelPath = this.o.modelPath(tier);
      if (!modelPath) throw new RouterError(404, 'model_not_found', `${tier} is not downloaded`);
      const handle = this.o.backend({ tier, modelPath, context: this.o.context(), gpu: !pinned && this.o.gpu() });
      const slot: Slot = { tier, pinned, handle, ready: handle.then((h) => h.ready.then(() => h)), loaded: false, inflight: 0, idle: null, dead: false };
      this.slots.set(tier, slot);
      this.lastError = null;
      this.changed();
      slot.ready.then(
        (h) => {
          if (slot.dead) return;
          slot.loaded = true;
          h.onExit((why) => {
            this.lastError = why;
            void this.drop(slot);
          });
          this.armIdle(slot);
          this.changed();
        },
        (e: Error) => {
          if (slot.dead) return;
          this.lastError = e.message;
          void this.drop(slot);
        }
      );
      return slot;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Loads `tier` now and runs one token through it, so the first real answer is quick. */
  async prewarm(tier: IrisTierId): Promise<void> {
    if (this.suspended && !this.pins(tier)) {
      this.resume = tier;
      return;
    }
    const slot = await this.slot(tier, true);
    const h = await slot.ready;
    if (slot.dead) return;
    await new Promise<void>((resolve) => {
      const body = JSON.stringify({ model: tier, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] });
      const req = http.request(
        `${h.url}/v1/chat/completions`,
        { method: 'POST', timeout: 60_000, headers: { 'content-type': 'application/json', authorization: `Bearer ${h.apiKey}` } },
        (res) => {
          res.resume();
          res.on('end', resolve);
        }
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve());
      req.on('close', () => resolve());
      req.end(body);
    });
  }

  /** A game starts: every model (but a pinned one in main memory) leaves, at once. */
  async vramFlush(): Promise<void> {
    if (this.suspended) return;
    this.suspended = true;
    const going = [...this.slots.values()].filter((s) => !s.pinned);
    // keep what was waiting to come back if a second game starts before it has loaded
    this.resume = going[0]?.tier ?? this.resume;
    await Promise.all(going.map((s) => this.drop(s)));
    this.changed();
  }

  /** The game ended: the model that was there comes back. */
  async vramRestore(): Promise<void> {
    if (!this.suspended) return;
    this.suspended = false;
    const tier = this.resume;
    this.changed();
    if (tier && this.o.modelPath(tier)) await this.prewarm(tier).catch((e: Error) => (this.lastError = e.message));
  }

  // ------------------------------------------------------------------ the HTTP side

  private resolve(model: unknown): IrisTierId {
    const tier = model === IRIS_ACTIVE ? this.o.selected() : model;
    if (!isIrisTier(tier) || !this.o.installed().includes(tier)) {
      throw new RouterError(404, 'model_not_found', model === IRIS_ACTIVE ? 'no Iris model is selected' : 'unknown or not downloaded model');
    }
    return tier;
  }

  private async serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => {
      if (res.headersSent) return res.end();
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      // A web page can reach 127.0.0.1 too: refuse browsers (they send Origin) and other host
      // names (DNS rebinding)
      const host = req.headers.host ?? '';
      if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) throw new RouterError(403, 'forbidden', 'wrong host');
      if (req.headers.origin !== undefined) throw new RouterError(403, 'forbidden', 'not for web pages');
      const url = (req.url ?? '').split('?')[0]!;
      if (req.method === 'GET' && url === '/health') return void send(200, { status: 'ok' });
      if (req.headers.authorization !== `Bearer ${IRIS_API_KEY}`) throw new RouterError(401, 'unauthorized', 'missing API key');
      if (req.method === 'GET' && url === '/v1/models') {
        const ids = [...(this.o.selected() ? [IRIS_ACTIVE] : []), ...this.o.installed()];
        return void send(200, { object: 'list', data: ids.map((id) => ({ id, object: 'model', owned_by: 'lithe' })) });
      }
      if (req.method !== 'POST' || !FORWARDED.has(url)) throw new RouterError(404, 'not_found', 'unknown path');
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY) throw new RouterError(413, 'too_large', 'request too large');
        chunks.push(c as Buffer);
      }
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      } catch {
        throw new RouterError(400, 'bad_request', 'not JSON');
      }
      const tier = this.resolve(body?.model);
      const slot = await this.slot(tier, false);
      // counted from here, so nobody else's load takes the model away meanwhile
      slot.inflight += 1;
      if (slot.idle) clearTimeout(slot.idle);
      try {
        const h = await slot.ready;
        await this.forward(h, url, JSON.stringify({ ...body, model: tier }), res);
      } finally {
        slot.inflight -= 1;
        this.armIdle(slot);
      }
    } catch (e) {
      const err = e instanceof RouterError ? e : new RouterError(502, 'model_failed', (e as Error).message);
      send(err.status, { error: { type: err.code, message: err.message } });
    }
  }

  private forward(h: BackendHandle, url: string, body: string, res: http.ServerResponse): Promise<void> {
    return new Promise((resolve, reject) => {
      const up = http.request(
        `${h.url}${url}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: `Bearer ${h.apiKey}` },
        },
        (r) => {
          res.writeHead(r.statusCode ?? 502, { 'content-type': r.headers['content-type'] ?? 'application/json' });
          // streamed answers (server-sent events) pass through as they are written
          r.pipe(res);
          r.on('error', () => res.destroy());
          r.on('end', resolve);
          r.on('close', resolve);
        }
      );
      up.on('error', (e) => (res.headersSent ? (res.destroy(), resolve()) : reject(e)));
      res.on('close', () => up.destroy());
      up.end(body);
    });
  }
}
