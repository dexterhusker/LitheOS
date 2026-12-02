import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { IRIS_RUNTIME, IRIS_WHISPER, type IrisTierId } from '../../../shared/iris';

/**
 * llama-server: where it is, installing LitheOS's pinned build, and running one process per
 * loaded model. Unloading a model means ending its process: the memory is certainly free.
 */

export const runtimeDir = (root: string) => path.join(root, 'runtime', `llama-${IRIS_RUNTIME.version}`);

/** The first llama-server in LitheOS's runtime folders. */
export function findRuntime(roots: string[]): string | null {
  return roots.map((r) => path.join(runtimeDir(r), 'llama-server')).find((p) => existsSync(p)) ?? null;
}

/** Unpacks the (already verified) archive; it holds one llama-<version>/ folder. */
export const extractRuntime = (archive: string, root: string): Promise<boolean> =>
  extractArchive(archive, root, `llama-${IRIS_RUNTIME.version}`, 'llama-server', runtimeDir(root));

export const whisperDir = (root: string) => path.join(root, 'runtime', `whisper-${IRIS_WHISPER.version}`);

/** whisper.cpp's command-line program in LitheOS's runtime folders. */
export function findWhisper(roots: string[]): string | null {
  return roots.map((r) => path.join(whisperDir(r), IRIS_WHISPER.binary)).find((p) => existsSync(p)) ?? null;
}

export const extractWhisper = (archive: string, root: string): Promise<boolean> =>
  extractArchive(archive, root, IRIS_WHISPER.folder, IRIS_WHISPER.binary, whisperDir(root));

/** `folder` of the archive, which must hold `program`, becomes `target`. */
function extractArchive(archive: string, root: string, folder: string, program: string, target: string): Promise<boolean> {
  const dir = path.join(root, 'runtime');
  const staging = path.join(dir, `.unpack-${folder}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  return new Promise((resolve) => {
    const child = spawn('tar', ['-xzf', archive, '-C', staging, '--no-same-owner'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => {
      try {
        const from = path.join(staging, folder);
        if (code !== 0 || !existsSync(path.join(from, program))) return resolve(false);
        rmSync(target, { recursive: true, force: true });
        renameSync(from, target);
        resolve(true);
      } catch {
        resolve(false);
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    });
  });
}

// ------------------------------------------------------------------ running a model

export interface ModelSpec {
  tier: IrisTierId;
  modelPath: string;
  context: number;
  /** Put the model's layers on the graphics card. */
  gpu: boolean;
}

export interface BackendHandle {
  /** http://127.0.0.1:<port> */
  url: string;
  apiKey: string;
  /** Resolves when the model answers; rejects if the process ends first. */
  ready: Promise<void>;
  /** Ends it; resolves once it is gone (its memory free). */
  stop(): Promise<void>;
  /** Called if it ends without being asked to. */
  onExit(cb: (error: string) => void): void;
}

export type Backend = (spec: ModelSpec) => Promise<BackendHandle>;

export const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

const healthy = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });

/** What the processor and memory allow: the thread count and the size of main memory. */
export interface LlamaHost {
  threads: number;
  /** Bytes of main memory. */
  ram: number;
}
export const hostNow = (): LlamaHost => ({ threads: Math.max(1, os.cpus().length), ram: os.totalmem() });

/**
 * Largest context on a model that runs on the processor. 2048 was too small: a few tool calls
 * and their output filled it and cut the answer off mid-sentence.
 */
export const CPU_CONTEXT = 8192;
/** Largest context on a computer with 4 GB or less (the only case that falls back). */
export const LOW_RAM_CONTEXT = 4096;
const LOW_RAM = 4 * 1024 ** 3 * 1.05; // a "4 GB" computer reports about 3.8 GiB

/** The context size to ask for: the preset, capped on the processor, and lower still on little memory. */
export const contextFor = (spec: ModelSpec, host: LlamaHost): number =>
  host.ram <= LOW_RAM ? Math.min(spec.context, LOW_RAM_CONTEXT) : spec.gpu ? spec.context : Math.min(spec.context, CPU_CONTEXT);

/** --threads: without it llama-server may use too few. */
export const llamaArgs = (spec: ModelSpec, port: number, host: LlamaHost = hostNow()): string[] => [
  '--model', spec.modelPath,
  '--alias', spec.tier,
  '--host', '127.0.0.1',
  '--port', String(port),
  '--threads', String(Math.max(1, host.threads)),
  '--ctx-size', String(contextFor(spec, host)),
  '--jinja',
  // -1: every layer on the card (llama.cpp clamps it to what the model has)
  ...(spec.gpu ? ['--n-gpu-layers', '-1'] : ['--n-gpu-layers', '0', '--device', 'none']),
];

export interface LlamaOptions {
  /** The program and any leading arguments (tests run a stand-in script with node). */
  command: () => string[] | null;
  env: () => NodeJS.ProcessEnv;
  /** Process ids are noted here, to end models left behind by a LitheOS that died. */
  pidFile: string;
  loadTimeoutMs?: number;
}

const running = new Set<number>();
function notePids(file: string): void {
  try {
    writeFileSync(file, [...running].join('\n'));
  } catch {
    // only a help for the next start
  }
}

/** Ends llama-servers a previous LitheOS left running (only processes that still are one). */
export function killLeftovers(pidFile: string): void {
  try {
    for (const pid of readFileSync(pidFile, 'utf8').split('\n').map(Number).filter((n) => n > 1)) {
      try {
        if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('llama-server')) process.kill(pid, 'SIGKILL');
      } catch {
        // gone already
      }
    }
    rmSync(pidFile, { force: true });
  } catch {
    // none noted
  }
}

/** Ends every model at once (LitheOS is quitting). */
export function killAllModels(): void {
  for (const pid of running) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone already
    }
  }
}

export function llamaBackend(o: LlamaOptions): Backend {
  return async (spec) => {
    const command = o.command();
    if (!command) throw new Error('the inference runtime is not installed');
    const [program, ...lead] = command as [string, ...string[]];
    const port = await freePort();
    const apiKey = randomBytes(24).toString('hex');
    const url = `http://127.0.0.1:${port}`;
    const env = o.env();
    // the key goes in the environment: arguments are visible to every process
    env.LLAMA_API_KEY = apiKey;
    env.LD_LIBRARY_PATH = path.dirname(program);
    delete env.LD_PRELOAD;
    const child = spawn(program, [...lead, ...llamaArgs(spec, port)], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let tail = '';
    child.stderr.on('data', (d: Buffer) => (tail = (tail + d.toString()).slice(-4000)));
    let stopping = false;
    let exitCb: ((error: string) => void) | null = null;
    if (child.pid) {
      running.add(child.pid);
      notePids(o.pidFile);
    }
    const gone = new Promise<string>((resolve) => {
      const end = (why: string) => {
        if (child.pid) running.delete(child.pid);
        notePids(o.pidFile);
        resolve(why);
      };
      child.on('error', (e) => end(e.message));
      child.on('close', (code, signal) => end(`llama-server ended (${signal ?? code})`));
    });
    void gone.then((why) => {
      if (stopping) return;
      console.error(`[iris] ${spec.tier}: ${why}\n${tail.split('\n').slice(-8).join('\n')}`);
      exitCb?.(why);
    });

    let loaded = false;
    const wait = async () => {
      const until = Date.now() + (o.loadTimeoutMs ?? 5 * 60_000);
      let dead: string | null = null;
      void gone.then((why) => (dead = why));
      // llama-server announces nothing when a model finishes loading: ask until it has
      while (!loaded) {
        if (dead) throw new Error(dead);
        if (Date.now() > until) throw new Error('the model took too long to load');
        loaded = await healthy(url);
        if (!loaded) await new Promise((r) => setTimeout(r, 200));
      }
    };
    return {
      url,
      apiKey,
      ready: wait(),
      onExit: (cb) => (exitCb = cb),
      async stop() {
        stopping = true;
        child.kill('SIGTERM');
        const force = setTimeout(() => child.kill('SIGKILL'), 3000);
        await gone;
        clearTimeout(force);
      },
    };
  };
}

interface FakeRequest {
  stream?: boolean;
  messages?: { role: string; content: string }[];
}

/**
 * What the pretend model says. A few words make it act like a real one in development:
 * "try: <command>" proposes running it, "save: <text>" proposes writing a file, "code" answers
 * with a code block; after a tool it reports what came back.
 */
export function fakeReply(tier: string, body: FakeRequest): { text: string; call?: { name: string; arguments: string }; hang?: boolean } {
  const last = body.messages?.at(-1);
  // test hooks: show the system prompt, answer nothing, or never answer
  if (last?.role === 'user' && /\becho system\b/.test(last.content)) return { text: body.messages?.[0]?.content ?? '' };
  if (last?.role === 'user' && /\bgo silent\b/.test(last.content)) return { text: '' };
  if (last?.role === 'user' && /\bgo hang\b/.test(last.content)) return { text: '', hang: true };
  if (last?.role === 'tool') return { text: `(test mode) ${tier} got: ${last.content.split('\n')[0]}` };
  const said = last?.content.split('\n\n').at(-1) ?? '';
  const command = /\btry: (.+)$/m.exec(said);
  if (command) return { text: '(test mode) I can run that.', call: { name: 'run_command', arguments: JSON.stringify({ command: command[1] }) } };
  const note = /\bsave: (.+)$/m.exec(said);
  if (note) return { text: '(test mode) I can save that.', call: { name: 'write_file', arguments: JSON.stringify({ path: 'Documents/iris-note.txt', content: `${note[1]}\n` }) } };
  if (/\bcode\b/i.test(said)) {
    return { text: `(test mode) ${tier} wrote this:\n\n\`\`\`bash\n#!/bin/bash\n# count the files here\nfor f in *; do\n  echo "$f"\ndone | wc -l\n\`\`\`\n\nRun it in any folder.` };
  }
  const attached = body.messages?.at(-1)?.content.match(/<attachment /g)?.length ?? 0;
  return { text: `(test mode) ${tier}${attached ? ` read ${attached} attachment(s)` : ''}: this is a pretend answer, written a few words at a time.` };
}

/** Development fake: a tiny server in this process that answers like a loading model. */
export function fakeBackend(loadMs = 600): Backend {
  return async (spec) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        let asked: FakeRequest = {};
        try {
          asked = JSON.parse(body) as FakeRequest;
        } catch {
          // a health check
        }
        const reply = fakeReply(spec.tier, asked);
        if (reply.hang) return; // never answers
        if (!asked.stream) {
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify({
              object: 'chat.completion',
              model: spec.tier,
              choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: reply.text } }],
            })
          );
          return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const send = (delta: object, extra: object = {}) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }], ...extra })}\n\n`);
        const pieces = reply.text.match(/\S+\s*|\s+/g) ?? [];
        let i = 0;
        const tick = setInterval(() => {
          if (i < pieces.length) {
            send({ content: pieces[i++] });
            return;
          }
          clearInterval(tick);
          if (reply.call) send({ tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: reply.call }] });
          send({}, { timings: { predicted_per_second: 42 } });
          res.end('data: [DONE]\n\n');
        }, 40);
        res.on('close', () => clearInterval(tick));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as net.AddressInfo;
    let stopped = false;
    let timer: NodeJS.Timeout | null = null;
    let fail: ((e: Error) => void) | null = null;
    const ready = new Promise<void>((resolve, reject) => {
      fail = reject;
      timer = setTimeout(resolve, loadMs);
    });
    ready.catch(() => undefined);
    return {
      url: `http://127.0.0.1:${port}`,
      apiKey: 'fake',
      ready,
      onExit: () => undefined,
      async stop() {
        if (stopped) return;
        stopped = true;
        if (timer) clearTimeout(timer);
        fail?.(new Error('stopped'));
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
      },
    };
  };
}
