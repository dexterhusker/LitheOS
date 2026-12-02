import { app, clipboard, screen } from 'electron';
import os from 'node:os';
import type { LogLine } from '../../../shared/ipc';
import { childEnv, run, runWithInput, useFakes } from '../../env';
import { handle } from '../../hub';
import { compositorBackend } from '../../compositor';
import { translate } from '../../../shared/i18n';
import { showDialog } from '../../surfaces/popups';
import { getEdition } from '../edition';
import { getGpus } from '../graphics';
import { defaults, getSettings, updateSettings } from '../settings';

/**
 * Settings → Backup & System → Diagnostics: the system's error messages since this start
 * (journalctl; the installer puts the user in systemd-journal), a report to paste into a bug
 * report (hardware and LitheOS's graphics state, without names, addresses or serials), and
 * putting LitheOS's settings back to how they came.
 */

async function journal(): Promise<LogLine[]> {
  if (useFakes) {
    return [
      { time: '09:14:02', unit: 'kernel', message: 'ACPI BIOS Error (bug): Could not resolve symbol [\\_SB.PC00.PEG1.PEGP], AE_NOT_FOUND' },
      { time: '09:14:05', unit: 'bluetoothd', message: 'Failed to set mode: Failed (0x03)' },
    ];
  }
  const r = await runWithInput('journalctl', ['-p', 'err', '-b', '--no-pager', '-n', '200', '-o', 'json'], '', { env: { ...childEnv(), LC_ALL: 'C' }, timeout: 15_000 });
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        const j = JSON.parse(l) as Record<string, string>;
        const t = new Date(Number(j.__REALTIME_TIMESTAMP) / 1000);
        return { time: t.toTimeString().slice(0, 8), unit: j.SYSLOG_IDENTIFIER || j._COMM || '', message: String(j.MESSAGE ?? '') };
      } catch {
        return null;
      }
    })
    .filter((x): x is LogLine => !!x)
    .reverse();
}

/** Hardware and graphics facts, with nothing that identifies the person or the machine. */
async function report(): Promise<string> {
  const scrub = (s: string) =>
    s
      .replace(new RegExp(os.userInfo().username, 'g'), '<user>')
      .replace(new RegExp(os.hostname(), 'g'), '<host>')
      .replace(/([0-9a-f]{2}:){5}[0-9a-f]{2}/gi, '<mac>')
      .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>');
  const lines: string[] = [];
  lines.push(`LitheOS ${app.getVersion()}${getEdition().edition ? ` (${getEdition().edition})` : ''}`);
  lines.push(`Kernel: ${os.release()} ${os.arch()}`);
  lines.push(`CPU: ${os.cpus()[0]?.model ?? '?'} × ${os.cpus().length}`);
  lines.push(`Memory: ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB`);
  for (const g of getGpus()) lines.push(`GPU: ${g.name} [${g.vendor}] driver ${g.driver ?? 'none'}`);
  lines.push(`Chromium GPU: ${JSON.stringify(app.getGPUFeatureStatus())}`);
  lines.push(`Compositor: ${compositorBackend() ?? 'none'}`);
  for (const d of screen.getAllDisplays()) lines.push(`Screen: ${d.size.width}x${d.size.height} @${d.displayFrequency} Hz, scale ${d.scaleFactor}`);
  const s = getSettings();
  lines.push(`Settings: theme ${s.theme}, scale ${s.display.scale}, glass ${s.appearance.glass}, acceleration ${s.graphics.acceleration}, compositor ${s.graphics.compositor}`);
  if (!useFakes) {
    const virt = (await run('systemd-detect-virt', [], 3000))?.trim();
    if (virt) lines.push(`Virtualisation: ${virt}`);
    const pci = await run('lspci', ['-nnk'], 5000);
    if (pci) lines.push('', '--- lspci -nnk', pci.trim());
    const x = await run('xrandr', ['--query'], 5000);
    if (x) lines.push('', '--- xrandr', x.trim());
  }
  const errors = (await journal()).slice(0, 40);
  if (errors.length) lines.push('', '--- errors since start', ...errors.map((e) => `${e.time} ${e.unit}: ${e.message}`));
  return scrub(lines.join('\n'));
}

/** Everything back to how LitheOS comes, except the language, keyboard, screens and dock apps. */
async function resetAll(): Promise<boolean> {
  const lang = getSettings().language;
  const ok = await showDialog({
    kind: 'confirm',
    title: translate(lang, 'settings.diag.reset.title'),
    message: translate(lang, 'settings.diag.reset.message'),
    confirmLabel: translate(lang, 'settings.diag.reset.confirm'),
    cancelLabel: translate(lang, 'common.cancel'),
    danger: true,
  });
  if (ok !== true) return false;
  const cur = getSettings();
  const d = defaults();
  // Lithe Light comes with solid surfaces
  if (getEdition().edition === 'light') d.appearance.glass = 0;
  updateSettings({ ...d, language: cur.language, keyboard: cur.keyboard, display: { ...d.display, layouts: cur.display.layouts, mode: cur.display.mode }, dock: { ...d.dock, pinned: cur.dock.pinned } });
  return true;
}

export function startDiagnostics(): void {
  handle('diag:journal', () => journal());
  handle('diag:copyReport', async () => {
    clipboard.writeText(await report());
    return true;
  });
  handle('diag:reset', () => resetAll());
}
