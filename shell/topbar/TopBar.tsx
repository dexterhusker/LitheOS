import { useEffect, useState, type MouseEvent } from 'react';
import { useTopic } from '@shared/app/hooks';
import { useSettings } from '@shared/app/mount';
import { getLanguage, t } from '@shared/i18n';
import type { AppInfo, AudioState, BluetoothState, InputState, MenuEntry, MonitorSample, NetworkState, PopupName, PowerState, WindowsState } from '@shared/ipc';
import {
  BatteryIcon,
  BluetoothIcon,
  EthernetIcon,
  LogoIcon,
  SpeakerIcon,
  SpeakerMutedIcon,
  WifiIcon,
  WifiOffIcon,
  wifiLevel,
} from '@shared/ui/icons';

const lithe = window.lithe;
const NO_WINDOWS: WindowsState = { windows: [], activeId: null, frontApp: null, background: [] };

/** A token's colour as plain #rrggbb: see-through ones (rgba) are laid over `under`. */
function solid(color: string, under: string): string {
  const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const parse = (c: string): number[] | null => {
    if (/^#[0-9a-f]{6}$/i.test(c)) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1);
    const m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/i.exec(c);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null;
  };
  const top = parse(color);
  const bottom = parse(under) ?? [255, 255, 255, 1];
  if (!top) return under;
  const a = top[3]!;
  return hex(...([0, 1, 2].map((i) => top[i]! * a + bottom[i]! * (1 - a)) as [number, number, number]));
}

/** "firefox-esr" / "org.gnome.Nautilus" -> "Firefox-esr" / "Nautilus" (windows of unknown apps). */
const prettyClass = (cls: string) => {
  const last = cls.split('.').pop() ?? cls;
  return last ? last[0]!.toUpperCase() + last.slice(1) : '';
};

const rectOf = (e: MouseEvent<HTMLElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

/**
 * Top bar. Left: the LitheOS menu and the focused app's name. Right: status icons (open the
 * Control Centre) and the clock (opens the calendar). Popups are their own windows.
 */
/** The time, updated each second (seconds shown) or at the start of each minute. */
function useClock(seconds: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const step = seconds ? 1000 : 60_000;
    const schedule = () => {
      timer = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, step - (Date.now() % step) + 20);
    };
    setNow(new Date());
    schedule();
    return () => window.clearTimeout(timer);
  }, [seconds]);
  return now;
}

/** 1234567 bytes/s -> "1.2 MB/s". */
function speed(n: number): string {
  if (n < 1000) return `${Math.round(n)} B/s`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB/s`;
  return `${(n / 1_000_000).toFixed(1)} MB/s`;
}

export function TopBar() {
  const windows = useTopic(lithe?.windows, NO_WINDOWS);
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const audio = useTopic<AudioState | null>(lithe?.audio, null);
  const power = useTopic<PowerState | null>(lithe?.power, null);
  const open = useTopic<PopupName | null>(lithe?.shell.open, null);
  const settings = useSettings();
  const bar = settings.topbar;
  const bt = useTopic<BluetoothState | null>(lithe?.bluetooth, null);
  const input = useTopic<InputState | null>(lithe?.input, null);
  const load = useTopic<MonitorSample | null>(bar.netSpeed || bar.monitor ? lithe?.monitor : undefined, null);
  const [menuOpen, setMenuOpen] = useState<'lithe' | 'app' | 'layout' | null>(null);
  const now = useClock(bar.seconds);

  const locale = getLanguage();
  const date = [
    bar.weekday ? now.toLocaleDateString(locale, { weekday: 'short' }) : '',
    bar.date ? now.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '',
  ]
    .filter(Boolean)
    .join(' ');
  const time = now.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: bar.seconds ? '2-digit' : undefined,
    hour12: !settings.time.clock24,
  });
  const layouts = input?.layout.layouts ?? [];
  const layout = layouts[input?.layout.active ?? 0];
  const layoutCode = layout ? (layout.variant && layout.variant.length <= 3 ? layout.variant : layout.layout).toUpperCase() : '';

  const openLayouts = async (e: MouseEvent<HTMLElement>) => {
    if (!lithe || !input) return;
    setMenuOpen('layout');
    const choice = await lithe.shell.menu({
      items: [
        ...input.layout.layouts.map((l, i) => ({
          id: String(i),
          label: `${l.layout.toUpperCase()}${l.variant ? ` (${l.variant})` : ''}`,
          checked: i === input.layout.active,
        })),
        null,
        { id: 'settings', label: t('topbar.layout.settings') },
      ],
      anchor: rectOf(e),
      placement: 'below',
    });
    setMenuOpen(null);
    if (choice === 'settings') void lithe.apps.launch('lithe:settings', ['time#keyboard']);
    else if (choice !== null) void lithe.input.setLayout(Number(choice));
  };

  const active = windows.windows.find((w) => w.id === windows.activeId);
  // an app with no window left that keeps running stays in the bar (macOS)
  const front = active ? undefined : apps.find((a) => a.id === windows.frontApp);
  const appName = active
    ? apps.find((a) => a.id === active.appId)?.name || prettyClass(active.wmClass) || active.title
    : front?.name ?? t('topbar.desktop');

  const openMenu = async (e: MouseEvent<HTMLElement>) => {
    if (!lithe) return;
    const items: MenuEntry[] = [
      { id: 'about', label: t('topbar.menu.about') },
      null,
      { id: 'settings', label: t('topbar.menu.settings') },
      null,
      { id: 'sleep', label: t('topbar.menu.sleep'), disabled: !power?.canSuspend },
      { id: 'restart', label: t('topbar.menu.restart') },
      { id: 'shutdown', label: t('topbar.menu.shutdown') },
      null,
      { id: 'lock', label: t('topbar.menu.lock') },
    ];
    setMenuOpen('lithe');
    const choice = await lithe.shell.menu({ items, anchor: rectOf(e), placement: 'below' });
    setMenuOpen(null);
    if (choice === 'about') void lithe.apps.launch('lithe:settings', ['about']);
    else if (choice === 'settings') void lithe.apps.launch('lithe:settings');
    else if (choice === 'sleep') lithe.power.suspend();
    else if (choice === 'lock') lithe.lock.lock();
    else if (choice === 'restart' || choice === 'shutdown') {
      const restart = choice === 'restart';
      const ok = await lithe.shell.dialog({
        kind: 'confirm',
        title: t(restart ? 'power.confirmRestart.title' : 'power.confirmShutdown.title'),
        message: t('power.confirm.message'),
        confirmLabel: t(restart ? 'topbar.menu.restart.short' : 'topbar.menu.shutdown.short'),
        cancelLabel: t('common.cancel'),
        danger: !restart,
      });
      if (ok) {
        if (restart) lithe.power.restart();
        else lithe.power.shutdown();
      }
    }
  };

  /** The app name's menu (like macOS's app menu); on the desktop, a few desktop actions. */
  const openAppMenu = async (e: MouseEvent<HTMLElement>) => {
    if (!lithe) return;
    const anchor = rectOf(e);
    if (front) {
      const pinned = settings.dock.pinned.includes(front.id);
      setMenuOpen('app');
      const choice = await lithe.shell.menu({
        items: [
          { id: 'new', label: t('dock.newWindow') },
          null,
          { id: 'pin', label: t('dock.keepInDock'), checked: pinned },
          null,
          { id: 'quit', label: t('topbar.app.quit', { name: appName }) },
        ],
        anchor,
        placement: 'below',
      });
      setMenuOpen(null);
      if (choice === 'new') void lithe.apps.launch(front.id, [], true);
      else if (choice === 'pin') {
        if (pinned) lithe.dock.unpin(front.id);
        else lithe.dock.pin(front.id);
      } else if (choice === 'quit') lithe.windows.closeApp(front.id);
      return;
    }
    if (!active) {
      setMenuOpen('app');
      const choice = await lithe.shell.menu({
        items: [
          { id: 'files', label: t('topbar.desktop.files') },
          { id: 'wallpaper', label: t('desktop.changeWallpaper') },
          null,
          { id: 'settings', label: t('topbar.menu.settings') },
        ],
        anchor,
        placement: 'below',
      });
      setMenuOpen(null);
      if (choice === 'files') void lithe.apps.launch('lithe:files');
      else if (choice === 'wallpaper') void lithe.apps.launch('lithe:settings', ['personalisation']);
      else if (choice === 'settings') void lithe.apps.launch('lithe:settings');
      return;
    }
    const key = active.appId ?? active.wmClass;
    const pinned = active.appId ? settings.dock.pinned.includes(active.appId) : false;
    const items: MenuEntry[] = [];
    if (active.appId) items.push({ id: 'new', label: t('dock.newWindow') }, null);
    items.push({ id: 'minimise', label: t('frame.minimize') }, { id: 'close', label: t('topbar.app.closeWindow') });
    if (active.appId) items.push(null, { id: 'pin', label: t('dock.keepInDock'), checked: pinned });
    items.push(
      null,
      { id: 'quit', label: t('topbar.app.quit', { name: appName }) },
      { id: 'force', label: t('topbar.app.forceQuit', { name: appName }) }
    );
    setMenuOpen('app');
    const choice = await lithe.shell.menu({ items, anchor, placement: 'below' });
    setMenuOpen(null);
    if (choice === 'new' && active.appId) void lithe.apps.launch(active.appId, [], true);
    else if (choice === 'minimise') lithe.windows.minimise(active.id);
    else if (choice === 'close') lithe.windows.close(active.id);
    else if (choice === 'pin' && active.appId) {
      if (pinned) lithe.dock.unpin(active.appId);
      else lithe.dock.pin(active.appId);
    } else if (choice === 'quit') lithe.windows.closeApp(key);
    else if (choice === 'force') {
      const ok = await lithe.shell.dialog({
        kind: 'confirm',
        title: t('topbar.forceQuit.title', { name: appName }),
        message: t('topbar.forceQuit.message'),
        confirmLabel: t('topbar.forceQuit.confirm'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (ok) lithe.windows.forceQuit(key);
    }
  };

  // The colours other apps' title bars are drawn with (openbox theme, system/services/wmtheme)
  useEffect(() => {
    const id = window.setTimeout(() => {
      const css = getComputedStyle(document.documentElement);
      const read = (n: string) => css.getPropertyValue(`--lithe-${n}`).trim();
      const surface = solid(read('surface-solid'), '#ffffff');
      lithe?.shell.wmColors({
        surface,
        text: solid(read('text'), surface),
        muted: solid(read('text-muted'), surface),
        border: solid(read('border'), surface), // the line under our own header
        danger: solid(read('danger'), surface),
        dotClose: solid(read('dot-close'), surface),
        dotMin: solid(read('dot-min'), surface),
        dotFull: solid(read('dot-full'), surface),
      });
    }, 50);
    return () => window.clearTimeout(id);
  }, [settings.theme, settings.accent]);

  const item = (pressed: boolean) =>
    `flex h-[24px] items-center gap-2 rounded-[6px] px-2 transition-colors ${pressed ? 'bg-pressed' : 'hover:bg-hover'}`;

  const glass = lithe?.compositing ?? false;
  const island = bar.style === 'island' && glass;
  return (
    <header
      className={`flex items-center justify-between px-2 text-[13px] text-text ${
        island
          ? 'mx-1.5 mt-[3px] h-[calc(100%-6px)] rounded-[var(--lithe-radius-md)] border border-line bg-surface'
          : `h-full ${glass ? 'bg-surface' : 'bg-surface-solid'}`
      }`}
    >
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" className={item(menuOpen === 'lithe')} aria-label={t('topbar.menu.label')} onClick={openMenu}>
          <LogoIcon size={16} className="text-accent" />
        </button>
        <button type="button" className={`${item(menuOpen === 'app')} min-w-0 font-semibold`} onClick={openAppMenu}>
          <span className="truncate">{appName}</span>
        </button>
      </div>
      <div className="flex items-center gap-1 tabular-nums">
        {bar.monitor && load && (
          <span className="flex h-[24px] items-center gap-2 px-1.5 text-[11.5px] text-muted" data-tip={t('topbar.monitor.tip')}>
            <span>CPU {Math.round(load.cpu * 100)}%</span>
            <span>RAM {load.memTotal ? Math.round((load.memUsed / load.memTotal) * 100) : 0}%</span>
          </span>
        )}
        {bar.netSpeed && load && (
          <span className="flex h-[24px] items-center gap-1.5 px-1.5 text-[11.5px] text-muted" data-tip={t('topbar.netSpeed.tip')}>
            <span>↓ {speed(load.rx)}</span>
            <span>↑ {speed(load.tx)}</span>
          </span>
        )}
        {bar.keyboard && layouts.length > 1 && (
          <button type="button" className={`${item(menuOpen === 'layout')} text-[11.5px] font-semibold`} aria-label={t('topbar.layout.label')} onClick={(e) => void openLayouts(e)}>
            {layoutCode}
          </button>
        )}
        <button
          type="button"
          className={item(open === 'controlcentre')}
          aria-label={t('controlcentre.title')}
          onClick={(e) => lithe?.shell.toggle('controlcentre', rectOf(e))}
        >
          <NetworkIcon net={net} />
          {bar.bluetooth && bt?.available && bt.powered && <BluetoothIcon size={15} />}
          {bar.volume && audio?.available && <VolumeIcon audio={audio} />}
          {power?.battery && (
            <span className="flex items-center gap-1">
              {bar.batteryPercent && <span className="text-[12px]">{power.battery.percent}%</span>}
              <BatteryIcon size={20} percent={power.battery.percent} charging={power.battery.charging} />
            </span>
          )}
        </button>
        <button
          type="button"
          className={item(open === 'calendar')}
          aria-label={t('calendar.title')}
          onClick={(e) => lithe?.shell.toggle('calendar', rectOf(e))}
        >
          {date && <span>{date}</span>}
          <span className="font-medium">{time}</span>
        </button>
      </div>
    </header>
  );
}

function NetworkIcon({ net }: { net: NetworkState | null }) {
  if (!net) return null;
  const c = net.connection;
  if (c?.kind === 'ethernet') return <EthernetIcon size={16} />;
  if (c?.kind === 'wifi') return <WifiIcon size={16} level={wifiLevel(c.strength)} />;
  if (c) return <EthernetIcon size={16} />;
  return <WifiOffIcon size={16} />;
}

function VolumeIcon({ audio }: { audio: AudioState }) {
  if (audio.muted || audio.volume === 0) return <SpeakerMutedIcon size={16} />;
  return <SpeakerIcon size={16} level={audio.volume > 0.66 ? 3 : audio.volume > 0.33 ? 2 : 1} />;
}
