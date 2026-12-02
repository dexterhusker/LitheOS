import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GamingState } from '../../../shared/ipc';
import type { Settings } from '../../../shared/settingsSchema';
import { call, getSessionBus } from '../../dbus';
import { CONFIG_DIR, findExecutable, run, setChildEnv, useFakes } from '../../env';
import { handle, topic } from '../../hub';
import { adminHelper } from '../admin';
import { getX11 } from '../../x11client';
import { boostRefresh } from '../display';
import { hasFeature, onFeaturesChange } from '../features';
import { setGameRunning } from '../graphics';
import { irisGameRunning } from '../iris';
import { setGameQuiet } from '../notifications';
import { getSettings, onSettingsChange } from '../settings';
import { getWindowsState, onWindowsChange } from '../windows';

/**
 * Settings → Gaming. While a game is in front and full screen (Steam/Proton/Wine games and the
 * usual emulators and launchers' games), LitheOS: raises the refresh rate, lets the game skip
 * the compositor, silences notifications and asks GameMode for full speed (its D-Bus API, for
 * the game's process). All of it goes back when the game leaves full screen or closes.
 * Also: MangoHud's overlay for games started from LitheOS, and a check of what games need.
 */

const state = topic<GamingState>('gaming', { active: null, checks: null });

/** WM_CLASS of game windows (Steam's games are steam_app_<id>). */
const GAME_CLASSES = /^(steam_app_\d+|steam_proton|gamescope|retroarch|dolphin-emu|pcsx2.*|rpcs3|yuzu|ryujinx|minecraft.*|factorio|.*\.exe)$/i;

function isGame(pid: number | null, wmClass: string): boolean {
  if (GAME_CLASSES.test(wmClass)) return true;
  if (!pid) return false;
  try {
    // Wine/Proton games: their command line names wine, Proton or Steam's game folders
    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
    return /proton|steamapps\/common|wine(64)?(-preloader)?\b|\.exe\b|heroic\/|lutris/i.test(cmd);
  } catch {
    return false;
  }
}

let current: { id: number; pid: number | null; name: string; gamemode: boolean } | null = null;

async function fullscreenActive(): Promise<{ id: number; pid: number | null; wmClass: string; title: string } | null> {
  const { activeId, windows } = getWindowsState();
  if (!activeId) return null;
  const w = windows.find((x) => x.id === activeId);
  if (!w) return null;
  const x = await getX11();
  if (!x) return null;
  const st = await x.getWords(activeId, await x.atom('_NET_WM_STATE')).catch(() => [] as number[]);
  if (!st.includes(await x.atom('_NET_WM_STATE_FULLSCREEN'))) return null;
  const pid = (await x.getWords(activeId, await x.atom('_NET_WM_PID')).catch(() => [] as number[]))[0] ?? null;
  return { id: activeId, pid, wmClass: w.wmClass, title: w.title };
}

async function gamemode(pid: number, on: boolean): Promise<boolean> {
  if (!hasFeature('gamemode')) return false;
  const bus = await getSessionBus();
  if (!bus) return false;
  try {
    const [r] = await call(bus, 'com.feralinteractive.GameMode', '/com/feralinteractive/GameMode', 'com.feralinteractive.GameMode', on ? 'RegisterGame' : 'UnregisterGame', 'i', [pid]);
    return r === 0;
  } catch {
    return false;
  }
}

async function start(g: { id: number; pid: number | null; title: string }): Promise<void> {
  const s = getSettings().gaming;
  current = { id: g.id, pid: g.pid, name: g.title, gamemode: false };
  if (s.boost) void boostRefresh(true, s.boostPrimaryOnly);
  if (s.unredirect) setGameRunning(true);
  if (s.dnd) setGameQuiet(true);
  // frees the graphics card of Iris's model (Iris Pulse stays)
  irisGameRunning(true);
  if (g.pid) current.gamemode = await gamemode(g.pid, true);
  state.set({ ...state.get(), active: { name: g.title, gamemode: current.gamemode } });
}

async function stop(): Promise<void> {
  const c = current;
  current = null;
  void boostRefresh(false, false);
  setGameRunning(false);
  setGameQuiet(false);
  irisGameRunning(false);
  if (c?.gamemode && c.pid) await gamemode(c.pid, false);
  state.set({ ...state.get(), active: null });
}

async function check(): Promise<void> {
  if (!getSettings().gaming.auto) {
    if (current) await stop();
    return;
  }
  const g = await fullscreenActive();
  const game = g && isGame(g.pid, g.wmClass) ? g : null;
  if (game && current?.id !== game.id) {
    if (current) await stop();
    await start(game);
  } else if (!game && current) await stop();
}

// ------------------------------------------------------------------ MangoHud

const MANGO = path.join(CONFIG_DIR, '..', 'MangoHud', 'MangoHud.conf');

/** MangoHud's settings for a preset; its overlay for games started from LitheOS. */
function applyMangoHud(s: Settings['gaming']): void {
  if (s.mangohud === 'off' || !hasFeature('mangohud')) {
    setChildEnv('MANGOHUD', null);
    return;
  }
  const presets: Record<string, string> = {
    fps: 'fps_only\n',
    compact: 'horizontal\nhud_compact\nfps\nframetime=0\ncpu_stats\ngpu_stats\nram\n',
    full: 'fps\nframetime\nframe_timing=1\ncpu_stats\ncpu_temp\ngpu_stats\ngpu_temp\ngpu_core_clock\ngpu_mem_clock\nvram\nram\nwine\ngamemode\n',
  };
  const text = `# Written by LitheOS (Settings → Gaming); Shift+F12 shows or hides it\n${presets[s.mangohud]}position=${s.mangohudPosition}\ntoggle_hud=Shift_R+F12\n`;
  try {
    mkdirSync(path.dirname(MANGO), { recursive: true });
    writeFileSync(MANGO, text);
  } catch (e) {
    console.error('[gaming] cannot write MangoHud.conf:', (e as Error).message);
  }
  setChildEnv('MANGOHUD', '1');
}

// ------------------------------------------------------------------ what games need

async function checks(): Promise<GamingState['checks']> {
  if (useFakes) {
    return { multiarch: true, vulkan: ['AMD Radeon RX 6600 (RADV NAVI23)'], gamemode: hasFeature('gamemode'), mangohud: hasFeature('mangohud'), steamDevices: hasFeature('steamDevices'), steam: false };
  }
  const arch = (await run('dpkg', ['--print-foreign-architectures'], 4000)) ?? '';
  const vk = hasFeature('vulkan') ? ((await run('vulkaninfo', ['--summary'], 15_000)) ?? '') : '';
  const vulkan = [...vk.matchAll(/deviceName\s*=\s*(.+)/g)].map((m) => m[1]!.trim()).filter((n) => !/llvmpipe/i.test(n));
  return {
    multiarch: /\bi386\b/.test(arch),
    vulkan,
    gamemode: hasFeature('gamemode'),
    mangohud: hasFeature('mangohud'),
    steamDevices: hasFeature('steamDevices'),
    steam: !!findExecutable('steam'),
  };
}

export function startGaming(): void {
  applyMangoHud(getSettings().gaming);
  onWindowsChange(() => void check());
  onSettingsChange((s, p) => {
    if (s.gaming.mangohud !== p.gaming.mangohud || s.gaming.mangohudPosition !== p.gaming.mangohudPosition) applyMangoHud(s.gaming);
    if (s.gaming.auto !== p.gaming.auto) void check();
  });
  onFeaturesChange(() => applyMangoHud(getSettings().gaming));
  handle('gaming:checks', async () => {
    const c = await checks();
    state.set({ ...state.get(), checks: c });
    return true;
  });
  handle('gaming:enableMultiarch', async () => {
    const r = await adminHelper(['multiarch'], 'admin.reason.feature');
    state.set({ ...state.get(), checks: await checks() });
    return r;
  });
}
