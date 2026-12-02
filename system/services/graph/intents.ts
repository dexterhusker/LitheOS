import { APP_INTENTS, INTENT_VERBS, isGraphApp, isIntentVerb, type GraphApp, type IntentRequest, type IntentResult, type IntentVerb } from '../../../shared/graph';

/**
 * App Intents: each native app registers what it can do for Iris (open, search, create,
 * summarize); one call shape for all of them, so a model can chain "find the flight note,
 * then add a task" in a single turn. Whether a call may run at all (the security level, the
 * app's Allow / Ask / Block) is decided before it gets here, by the ToolRunner.
 */

export type IntentHandler = (req: IntentRequest) => IntentResult | Promise<IntentResult>;
export type IntentHandlers = Partial<Record<IntentVerb, IntentHandler>>;

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max && !v.includes('\0');

/** A call as it came over IPC or from a model, or null when anything about it is off. */
export function validIntent(raw: unknown): IntentRequest | null {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isGraphApp(c.app) || !isIntentVerb(c.verb)) return null;
  if (!(APP_INTENTS[c.app] as readonly string[]).includes(c.verb)) return null;
  if (c.target !== undefined && !text(c.target, 4096)) return null;
  if (c.content !== undefined && !text(c.content, 256 * 1024)) return null;
  let options: Record<string, string> | undefined;
  if (c.options !== undefined) {
    if (!c.options || typeof c.options !== 'object') return null;
    const entries = Object.entries(c.options as Record<string, unknown>);
    if (entries.length > 8 || !entries.every(([k, v]) => /^[a-z]{1,20}$/.test(k) && text(v, 500))) return null;
    options = Object.fromEntries(entries) as Record<string, string>;
  }
  // create needs something to create; search needs words (an empty search is a listing, and is allowed)
  if (c.verb === 'create' && !(typeof c.target === 'string' && c.target.trim()) && !(typeof c.content === 'string' && c.content.trim())) return null;
  return {
    app: c.app,
    verb: c.verb,
    ...(c.target !== undefined ? { target: c.target as string } : {}),
    ...(c.content !== undefined ? { content: c.content as string } : {}),
    ...(options ? { options } : {}),
  };
}

export class IntentRegistry {
  private apps = new Map<GraphApp, IntentHandlers>();

  register(app: GraphApp, handlers: IntentHandlers): void {
    this.apps.set(app, handlers);
  }

  /** The app was switched off or uninstalled: it can no longer be asked anything. */
  unregister(app: GraphApp): void {
    this.apps.delete(app);
  }

  /** Apps that can be asked now, and what each can do. */
  available(): { app: GraphApp; verbs: IntentVerb[] }[] {
    return [...this.apps].map(([app, h]) => ({ app, verbs: INTENT_VERBS.filter((v) => !!h[v]) }));
  }

  has(app: GraphApp, verb?: IntentVerb): boolean {
    const h = this.apps.get(app);
    return !!h && (verb === undefined || !!h[verb]);
  }

  async invoke(req: IntentRequest, unavailable: string): Promise<IntentResult> {
    const fn = this.apps.get(req.app)?.[req.verb];
    if (!fn) return { ok: false, reply: unavailable };
    try {
      return await fn(req);
    } catch (e) {
      console.error(`[intent] ${req.app}.${req.verb} failed:`, (e as Error).message);
      return { ok: false, reply: unavailable };
    }
  }
}
