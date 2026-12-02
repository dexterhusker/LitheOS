import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * A resumable, checksum-verified download with curl (which follows the system's proxy
 * settings). The file is written as <dest>.part and only takes its name once its SHA-256
 * matches. Aborting keeps the .part, and the next call carries on from there.
 */

export class DownloadError extends Error {
  constructor(readonly kind: 'checksum' | 'network', message: string) {
    super(message);
  }
}

export interface DownloadOptions {
  url: string;
  dest: string;
  size: number;
  sha256: string;
  signal?: AbortSignal;
  onProgress?: (received: number) => void;
  onVerify?: () => void;
  env?: NodeJS.ProcessEnv;
  /** Tests only: a local http server. Real downloads are https, redirects included. */
  allowHttp?: boolean;
}

export const fileSize = (file: string): number => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};

export function sha256File(file: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file, { signal });
    stream.on('data', (d) => hash.update(d));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function curl(o: DownloadOptions, part: string): Promise<void> {
  const proto = o.allowHttp ? '=http,https' : '=https';
  const args = [
    '--fail', '--location', '--silent', '--show-error',
    '--proto', proto, '--proto-redir', proto,
    '--connect-timeout', '30', '--retry', '3', '--retry-delay', '2',
    // a connection that stops delivering for a minute is given up on (resuming is cheap)
    '--speed-limit', '1024', '--speed-time', '60',
    '--continue-at', '-', '--output', part, '--', o.url,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn('curl', args, { env: o.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)));
    const stop = () => child.kill('SIGTERM');
    o.signal?.addEventListener('abort', stop, { once: true });
    // curl has no machine-readable progress: the size of the file is it
    const timer = setInterval(() => o.onProgress?.(fileSize(part)), 500);
    const end = () => {
      clearInterval(timer);
      o.signal?.removeEventListener('abort', stop);
    };
    child.on('error', (e) => {
      end();
      reject(new DownloadError('network', e.message));
    });
    child.on('close', (code) => {
      end();
      o.onProgress?.(fileSize(part));
      if (code === 0 || o.signal?.aborted) resolve();
      else reject(new DownloadError('network', stderr.trim() || `curl exit ${code}`));
    });
  });
}

/** 'aborted' (the partial file stays) or 'done'. */
export async function download(o: DownloadOptions): Promise<'done' | 'aborted'> {
  const part = `${o.dest}.part`;
  mkdirSync(path.dirname(o.dest), { recursive: true });
  if (fileSize(part) > o.size) rmSync(part, { force: true });
  if (o.signal?.aborted) return 'aborted';
  if (fileSize(part) < o.size) await curl(o, part);
  if (o.signal?.aborted) return 'aborted';
  if (fileSize(part) !== o.size) throw new DownloadError('network', `incomplete: ${fileSize(part)} of ${o.size} bytes`);
  o.onVerify?.();
  let sum: string;
  try {
    sum = await sha256File(part, o.signal);
  } catch (e) {
    if (o.signal?.aborted) return 'aborted';
    throw e;
  }
  if (sum !== o.sha256) {
    // damaged or not what was published: nothing to resume from
    rmSync(part, { force: true });
    throw new DownloadError('checksum', `checksum mismatch for ${path.basename(o.dest)}`);
  }
  renameSync(part, o.dest);
  return 'done';
}
