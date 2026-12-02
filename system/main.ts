import { app, Menu } from 'electron';
import path from 'node:path';
import { openLitheApp, registerLitheApps } from './apps';
import { startAppFrames } from './apps/appWindow';
import { registerLitheScheme, startLitheProtocol } from './icons';
import { startAccount } from './services/account';
import { launchApp, startApps } from './services/apps';
import { startAudio } from './services/audio';
import { startBluetooth } from './services/bluetooth';
import { addCommand, startControl } from './services/control';
import { startEditor } from './services/editor';
import { startEdition } from './services/edition';
import { startFeatures } from './services/features';
import { startFiles } from './services/files';
import { isInstalledSystem, startInstaller } from './services/installer';
import { startNetwork } from './services/network';
import { startNotifications } from './services/notifications';
import { startPackages } from './services/packages';
import { startPower } from './services/power';
import { startPty } from './services/pty';
import { startRootApps } from './services/rootapps';
import { getSettings, startSettings, storedGraphics } from './services/settings';
import { refreshGraphics, setStartedAcceleration, startGraphics } from './services/graphics';
import { applyCompositor, lookFrom, stopCompositor, waitForCompositor } from './compositor';
import { startSystem } from './services/system';
import { startScale } from './scale';
import { startWindowGuard } from './services/windowGuard';
import { startFraming } from './services/framing';
import { startWindows } from './services/windows';
import { startWmTheme } from './services/wmtheme';
import { startWmConfig } from './services/wmconfig';
import { startDaylight } from './services/daylight';
import { startInput } from './services/input';
import { irisCommand, startIris } from './services/iris';
import { startMonitor } from './services/monitor';
import { startSuite } from './services/suite';
import { startMedia } from './services/media';
import { startDisplay } from './services/display';
import { startStorage } from './services/storage';
import { startFirewall } from './services/firewall';
import { startSecurity } from './services/security';
import { startUsers } from './services/users';
import { startStartup } from './services/startup';
import { startSoftware } from './services/software';
import { startLitheUpdate } from './services/litheupdate';
import { startPrinters } from './services/printers';
import { startDiagnostics } from './services/diagnostics';
import { startGaming } from './services/gaming';
import { startHotCorners } from './services/hotCorners';
import { startSwitcher } from './surfaces/switcher';
import { startSurfaceIpc } from './surfaces/common';
import { createDesktop } from './surfaces/desktop';
import { createDock } from './surfaces/dock';
import { createLauncher, toggleLauncher } from './surfaces/launcher';
import { startPopups, togglePopup, toggleSpotlight } from './surfaces/popups';
import { startFilePicker } from './surfaces/filePicker';
import { lockScreen, startLock } from './surfaces/lock';
import { createPreviews } from './surfaces/previews';
import { createTip } from './surfaces/tip';
import { createToasts } from './surfaces/toasts';
import { createTopBar } from './surfaces/topbar';
import { isX11Session } from './x11';

/**
 * LitheOS system process: starts the services in system/services/ and creates the shell
 * surfaces (each a real X11 window, see docs/ARCHITECTURE.md §3).
 */

// A bug in one service must not stop the desktop: Electron's default is a modal error box that
// blocks this process (and so the session's restart of it). Log it and keep going.
process.on('uncaughtException', (e) => console.error('[lithe] uncaught exception:', e));
process.on('unhandledRejection', (e) => console.error('[lithe] unhandled rejection:', e));

// Only one LitheOS per session (a second start, e.g. by hand during development, just exits).
if (!app.requestSingleInstanceLock()) {
  console.error('LitheOS is already running');
  app.exit(0);
}

registerLitheScheme(); // must happen before "ready"

// Graphics acceleration (Settings → System → Graphics) is chosen before the app is ready:
// 'auto' lets Chromium decide (it turns the GPU off for drivers it knows are broken).
const gfx = storedGraphics();
if (gfx.acceleration === 'off') app.disableHardwareAcceleration();
else if (gfx.acceleration === 'on') {
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
}
setStartedAcceleration(gfx.acceleration, gfx.compositor === 'off');

// Graphics problems show up in ~/.lithe.log: what Chromium draws with, and GPU process crashes.
app.on('child-process-gone', (_e, d) => {
  if (d.type === 'GPU') console.error(`[gpu] GPU process gone: ${d.reason} (exit ${d.exitCode})`);
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null); // no File/Edit/View bar on our windows
  startLitheProtocol();

  // Services (they work everywhere; hardware ones use fakes on Windows or with LITHE_FAKE=1).
  startSettings();
  startScale(); // before any window: pages are zoomed by the UI scale
  registerLitheApps();
  startApps();
  startWindows();
  startNetwork();
  startAudio();
  startBluetooth();
  startPower();
  startNotifications();
  startFiles();
  startSystem();
  startAccount();
  startPackages();
  startEditor();
  startPty();
  startGraphics();
  startInstaller();
  startFeatures();
  startEdition();
  startWmTheme();
  startWmConfig();
  startDaylight();
  startInput();
  startMonitor();
  startMedia();
  startDisplay();
  startStorage();
  startFirewall();
  startSecurity(); // after the edition (a fresh install's chosen level)
  startRootApps();
  startUsers();
  startStartup();
  startSoftware();
  startLitheUpdate();
  startPrinters();
  startDiagnostics();
  startGaming();
  startSuite(); // Notes, Tasks, Monitor, Preview, the Store and the Personal Graph
  startIris(); // after apps, edition and security (its registry and policy)
  startSurfaceIpc();
  startPopups();
  startAppFrames();
  startFilePicker();
  startLock();

  // `lithe-ctl <command>` (openbox keybinds and our apps' .desktop files use these).
  addCommand('launcher', () => toggleLauncher());
  addCommand('controlcentre', () => togglePopup('controlcentre'));
  addCommand('calendar', () => togglePopup('calendar'));
  addCommand('app', async ([id, ...args]) => {
    if (!id) return 'usage: lithe-ctl app <id> [file...]';
    // file:// URLs (from %U) become paths
    const appId = id.includes(':') || id.endsWith('.desktop') ? id : `lithe:${id}`;
    // Settings also takes a page name (lithe-ctl app settings bluetooth)
    const files = args
      .map((a) => (a.startsWith('file://') ? decodeURIComponent(a.slice(7)) : a))
      .filter((a) => path.isAbsolute(a) || ((appId === 'lithe:settings' || appId === 'lithe:iris' || appId === 'lithe:store') && /^[a-z-]{1,30}(#[a-z0-9-]{1,40})?$/.test(a)));
    const res = await launchApp(appId, files);
    return res.ok ? undefined : res.error;
  });
  addCommand('lock', () => lockScreen());
  addCommand('spotlight', () => toggleSpotlight()); // Super+Space
  addCommand('iris', irisCommand);
  startControl();

  // Shell surfaces only exist in a Linux X11 session (the OS, or the WSL dev screen).
  // On Windows we only open app windows for UI work.
  if (isX11Session()) {
    // Settings' compositor look (renderer, corners, blur...) replaces the session's picom
    // before any window exists; "off" stops it (surfaces are then solid).
    if (getSettings().graphics.compositor === 'off') await stopCompositor();
    else {
      await applyCompositor(lookFrom(getSettings()));
      await waitForCompositor(); // must happen before the first see-through window
    }
    refreshGraphics();
    // An installed system signs in automatically on tty1 and starts LitheOS locked: the lock
    // screen is the login screen, shown before the desktop exists.
    if (isInstalledSystem() && !getSettings().lockscreen.skipAtStart) lockScreen();
    createTip();
    createPreviews();
    createDesktop();
    createTopBar();
    createDock();
    createToasts();
    createLauncher();
    startWindowGuard();
    void startFraming();
    startHotCorners();
    startSwitcher();
  } else {
    createTip();
    openLitheApp(process.env.LITHE_OPEN_APP || 'settings', (process.env.LITHE_OPEN_ARGS ?? '').split('|').filter(Boolean));
  }
});

app.on('window-all-closed', () => {
  if (!isX11Session()) app.quit();
});
