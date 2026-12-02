/**
 * The Personal Graph and App Intents (docs/litheos_app_suite_personal_graph_architecture.md).
 *
 * Native apps donate small structured records ("entities") into one local SQLite + FTS5 index
 * when something is saved, and register typed intents (open, search, create, summarize) that
 * IrisAI can chain. The active window says what it shows (onscreen awareness). Everything here
 * is plain data so system/ and the pages share one contract.
 */

/** The apps that own a namespace in the graph and expose intents. */
export const GRAPH_APPS = ['notes', 'tasks', 'monitor', 'preview', 'store'] as const;
export type GraphApp = (typeof GRAPH_APPS)[number];
export const isGraphApp = (v: unknown): v is GraphApp => (GRAPH_APPS as readonly unknown[]).includes(v);

/** Every kind of record an app may donate. */
export const ENTITY_KINDS = ['Note', 'Task', 'TelemetrySnapshot', 'PreviewItem', 'Email', 'Event', 'Contact', 'Snippet', 'Transcript', 'ScreenshotOCR', 'FeedItem'] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];
export const isEntityKind = (v: unknown): v is EntityKind => (ENTITY_KINDS as readonly unknown[]).includes(v);

/** Which app owns which kind (an app can only write its own). */
export const KIND_OWNER: Partial<Record<EntityKind, GraphApp>> = {
  Note: 'notes',
  Task: 'tasks',
  TelemetrySnapshot: 'monitor',
  PreviewItem: 'preview',
};

export interface GraphEntity {
  /** Unique within its app and kind (a note's file path, a task's id). */
  id: string;
  app: GraphApp;
  kind: EntityKind;
  title: string;
  /** What full-text search looks into. */
  body: string;
  /** A file the record stands for (a note's .md file), if any. */
  path?: string;
  /** Small structured extras (due date, flag...). */
  meta?: Record<string, string | number | boolean | null>;
  /** Milliseconds since 1970. */
  updated: number;
}

export interface GraphHit {
  entity: GraphEntity;
  /** A short excerpt with the matched words in «», for showing. */
  snippet: string;
}

export interface GraphQuery {
  text: string;
  app?: GraphApp;
  kind?: EntityKind;
  limit?: number;
}

// ------------------------------------------------------------------ app intents

export const INTENT_VERBS = ['open', 'search', 'create', 'summarize'] as const;
export type IntentVerb = (typeof INTENT_VERBS)[number];
export const isIntentVerb = (v: unknown): v is IntentVerb => (INTENT_VERBS as readonly unknown[]).includes(v);

export interface IntentRequest {
  app: GraphApp;
  verb: IntentVerb;
  /** open: an id or path. search: the words. create: the title/text. summarize: an id (or none: the app's own overview). */
  target?: string;
  /** create: the body (a note's text, a task's notes). */
  content?: string;
  /** Small extras (task: due "2026-12-05", flagged "true"). */
  options?: Record<string, string>;
}

export interface IntentResult {
  ok: boolean;
  /** One short sentence in the interface's language. */
  reply: string;
  /** What was found or read (search results, a summary). */
  output?: string;
  /** The record that was created or opened. */
  id?: string;
}

/** Which verbs each app has (the intent table the tests and Settings read). */
export const APP_INTENTS: Record<GraphApp, readonly IntentVerb[]> = {
  notes: ['open', 'search', 'create', 'summarize'],
  tasks: ['open', 'search', 'create', 'summarize'],
  monitor: ['open', 'search', 'summarize'],
  preview: ['open', 'summarize'],
  store: ['open', 'search'],
};

/** How an intent counts for the security level and the Iris permission: reading, writing or just opening. */
export const intentClass = (verb: IntentVerb): 'read' | 'write' | 'open' => (verb === 'create' ? 'write' : verb === 'open' ? 'open' : 'read');

// ------------------------------------------------------------------ per-app Iris access

/** Allow, ask each time, or never: Settings → Iris AI → Apps. Can only narrow what the policy allows. */
export const APP_ACCESS = ['allow', 'ask', 'block'] as const;
export type AppAccess = (typeof APP_ACCESS)[number];
export const isAppAccess = (v: unknown): v is AppAccess => (APP_ACCESS as readonly unknown[]).includes(v);

export type AppAccessMap = Record<GraphApp, AppAccess>;

/** New apps start with Ask: nothing is read or written for Iris without the user's yes. */
export const DEFAULT_APP_ACCESS: AppAccessMap = { notes: 'ask', tasks: 'ask', monitor: 'allow', preview: 'ask', store: 'ask' };

// ------------------------------------------------------------------ onscreen awareness

/** What the focused window shows, as little as will do ("summarize this" needs no copy-paste). */
export interface ScreenContext {
  /** 'lithe:notes', 'firefox.desktop' ... or null: nothing is focused. */
  appId: string | null;
  /** The window's title. */
  title: string;
  /** The open document or item (a file path, a task id), if the app told us. */
  item: string | null;
  /** Selected text, if the app told us (cut at 2000 characters). */
  selection: string | null;
  /** Milliseconds since 1970. */
  at: number;
}

/** What an app window reports about itself. */
export interface ContextReport {
  item?: string | null;
  selection?: string | null;
}

export const EMPTY_CONTEXT: ScreenContext = { appId: null, title: '', item: null, selection: null, at: 0 };

// ------------------------------------------------------------------ notes, tasks (what the apps hold)

export interface NoteMeta {
  /** Absolute path of the .md file. */
  path: string;
  /** The file name without .md. */
  name: string;
  /** The first line of text, cut. */
  preview: string;
  updated: number;
}

export interface TaskItem {
  id: string;
  title: string;
  notes: string;
  /** "YYYY-MM-DD" or null. */
  due: string | null;
  flagged: boolean;
  done: boolean;
  /** Milliseconds since 1970; 0 while open. */
  doneAt: number;
  created: number;
  /** The note it was taken from (a path), if any. */
  fromNote: string | null;
}

export type TaskView = 'today' | 'scheduled' | 'flagged' | 'all' | 'done';

// ------------------------------------------------------------------ monitor (Activity Monitor)

export interface ProcessInfo {
  pid: number;
  name: string;
  /** Percent of one core since the last sample (can exceed 100 with several threads). */
  cpu: number;
  /** Resident memory in bytes. */
  mem: number;
  user: string;
  /** Memory on the graphics card in bytes; null: none or unknown. */
  vram: number | null;
  threads: number;
}

export interface GpuInfo {
  name: string;
  /** Share 0-1; null if the driver doesn't say. */
  usage: number | null;
  vramUsed: number;
  vramTotal: number;
  /** Degrees Celsius. */
  temp: number | null;
}

export interface UnitInfo {
  name: string;
  description: string;
  active: string;
  sub: string;
}

export interface ActivitySnapshot {
  at: number;
  processes: ProcessInfo[];
  gpus: GpuInfo[];
  /** Failed systemd units. */
  failedUnits: UnitInfo[];
  /** True when the numbers are made up (development without a Linux machine). */
  fake: boolean;
}

// ------------------------------------------------------------------ preview

export type PreviewKind = 'image' | 'pdf' | 'text' | 'markdown' | 'audio' | 'video' | 'other';

export interface PreviewFile {
  path: string;
  name: string;
  kind: PreviewKind;
  size: number;
  mime: string;
  /** Text files and Markdown: the text (cut at 512 KB). */
  text?: string;
  /** A lithe-preview:// address the page can load (images, PDFs, audio, video). */
  url?: string;
  /** The next and previous file in the same folder that can be previewed. */
  neighbours: { prev: string | null; next: string | null };
}

export interface PdfAnnotation {
  page: number;
  /** Highlight / note, in page fractions 0-1. */
  kind: 'highlight' | 'note';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
}
