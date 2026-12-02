import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IRIS_TIERS, IRIS_VOICE_MODELS, irisTierInfo, irisVoiceModelInfo, type IrisTierId, type IrisVoiceModelId } from '../../../shared/iris';

/**
 * The models on this computer. They live in /var/lib/lithe/iris/models (made by the
 * installer, owned by the user) when this user can write there, else in the user's own data
 * folder; both are read. manifest.json lists what was downloaded AND passed its checksum, so
 * a 20 GB file isn't hashed again at every start.
 */

export interface ManifestEntry {
  tier: IrisTierId;
  file: string;
  size: number;
  sha256: string;
  installedAt: string;
}

const manifestFile = (root: string) => path.join(root, 'manifest.json');

function readManifest(root: string): ManifestEntry[] {
  try {
    const j = JSON.parse(readFileSync(manifestFile(root), 'utf8')) as { models?: unknown };
    return Array.isArray(j.models) ? (j.models as ManifestEntry[]) : [];
  } catch {
    return [];
  }
}

function writeManifest(root: string, models: ManifestEntry[]): void {
  mkdirSync(root, { recursive: true });
  const tmp = `${manifestFile(root)}.new`;
  writeFileSync(tmp, `${JSON.stringify({ models }, null, 2)}\n`);
  renameSync(tmp, manifestFile(root));
}

function writableDir(dir: string): boolean {
  try {
    if (!existsSync(dir)) return false;
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export class ModelStore {
  /**
   * `system` is used only when it exists and is writable, else `home`. `pretend`: development
   * fakes keep the manifest and no model files.
   */
  constructor(
    private system: string | null,
    private home: string,
    readonly pretend = false
  ) {}

  /** Where new downloads go. */
  root(): string {
    return this.system && writableDir(this.system) ? this.system : this.home;
  }

  roots(): string[] {
    return [...new Set([...(this.system ? [this.system] : []), this.home])];
  }

  pathFor(tier: IrisTierId, root = this.root()): string {
    return path.join(root, 'models', irisTierInfo(tier).file);
  }

  /** The installed tier's folder and file, or null. */
  private locate(tier: IrisTierId): { root: string; file: string } | null {
    const info = irisTierInfo(tier);
    for (const root of this.roots()) {
      const entry = readManifest(root).find((e) => e.tier === tier && e.file === info.file && e.sha256 === info.sha256);
      if (!entry) continue;
      const file = this.pathFor(tier, root);
      if (this.pretend) return { root, file };
      try {
        if (statSync(file).size === info.size) return { root, file };
      } catch {
        // listed but gone: not installed
      }
    }
    return null;
  }

  modelPath(tier: IrisTierId): string | null {
    return this.locate(tier)?.file ?? null;
  }

  installed(): IrisTierId[] {
    return IRIS_TIERS.filter((t) => this.locate(t.id)).map((t) => t.id);
  }

  /** Bytes the installed models take. */
  used(): number {
    return this.installed().reduce((n, id) => n + irisTierInfo(id).size, 0);
  }

  /** A download that passed its checksum. */
  record(tier: IrisTierId, root = this.root()): void {
    const info = irisTierInfo(tier);
    const others = readManifest(root).filter((e) => e.tier !== tier);
    writeManifest(root, [...others, { tier, file: info.file, size: info.size, sha256: info.sha256, installedAt: new Date().toISOString() }]);
  }

  /** Deletes the model (and anything half-downloaded). False: this user may not. */
  remove(tier: IrisTierId): boolean {
    let ok = true;
    for (const root of this.roots()) {
      try {
        const entries = readManifest(root);
        if (entries.some((e) => e.tier === tier)) writeManifest(root, entries.filter((e) => e.tier !== tier));
        rmSync(this.pathFor(tier, root), { force: true });
        rmSync(`${this.pathFor(tier, root)}.part`, { force: true });
      } catch (e) {
        console.error('[iris] cannot delete a model:', (e as Error).message);
        ok = false;
      }
    }
    return ok;
  }
}

// ------------------------------------------------------------------ speech-to-text models

export interface VoiceEntry {
  id: IrisVoiceModelId;
  file: string;
  size: number;
  sha256: string;
  installedAt: string;
}

const voiceManifest = (root: string) => path.join(root, 'voice.json');

function readVoice(root: string): VoiceEntry[] {
  try {
    const j = JSON.parse(readFileSync(voiceManifest(root), 'utf8')) as { models?: unknown };
    return Array.isArray(j.models) ? (j.models as VoiceEntry[]) : [];
  } catch {
    return [];
  }
}

function writeVoice(root: string, models: VoiceEntry[]): void {
  mkdirSync(root, { recursive: true });
  const tmp = `${voiceManifest(root)}.new`;
  writeFileSync(tmp, `${JSON.stringify({ models }, null, 2)}\n`);
  renameSync(tmp, voiceManifest(root));
}

/** Whisper's models, in the same folders as the language models (<root>/voice/). */
export class VoiceStore {
  constructor(private models: ModelStore) {}

  pathFor(id: IrisVoiceModelId, root = this.models.root()): string {
    return path.join(root, 'voice', irisVoiceModelInfo(id).file);
  }

  modelPath(id: IrisVoiceModelId): string | null {
    const info = irisVoiceModelInfo(id);
    for (const root of this.models.roots()) {
      if (!readVoice(root).some((e) => e.id === id && e.sha256 === info.sha256)) continue;
      const file = this.pathFor(id, root);
      if (this.models.pretend) return file;
      try {
        if (statSync(file).size === info.size) return file;
      } catch {
        // listed but gone: not installed
      }
    }
    return null;
  }

  installed(): IrisVoiceModelId[] {
    return IRIS_VOICE_MODELS.filter((m) => this.modelPath(m.id)).map((m) => m.id);
  }

  /** The chosen model if it is here, else the most accurate one that is. */
  pick(wanted: IrisVoiceModelId | ''): { id: IrisVoiceModelId; path: string } | null {
    const installed = this.installed();
    const id = wanted && installed.includes(wanted) ? wanted : installed.at(-1);
    return id ? { id, path: this.modelPath(id)! } : null;
  }

  used(): number {
    return this.installed().reduce((n, id) => n + irisVoiceModelInfo(id).size, 0);
  }

  record(id: IrisVoiceModelId, root = this.models.root()): void {
    const info = irisVoiceModelInfo(id);
    writeVoice(root, [...readVoice(root).filter((e) => e.id !== id), { id, file: info.file, size: info.size, sha256: info.sha256, installedAt: new Date().toISOString() }]);
  }

  remove(id: IrisVoiceModelId): boolean {
    let ok = true;
    for (const root of this.models.roots()) {
      try {
        const entries = readVoice(root);
        if (entries.some((e) => e.id === id)) writeVoice(root, entries.filter((e) => e.id !== id));
        rmSync(this.pathFor(id, root), { force: true });
        rmSync(`${this.pathFor(id, root)}.part`, { force: true });
      } catch (e) {
        console.error('[iris] cannot delete a speech model:', (e as Error).message);
        ok = false;
      }
    }
    return ok;
  }
}
