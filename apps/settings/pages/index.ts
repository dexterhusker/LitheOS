import type { ComponentType } from 'react';
import type { Navigate, PageId, SearchEntry } from '../registry';
import * as personalisationHub from './personalisation/Hub';
import * as theme from './personalisation/Theme';
import * as wallpaper from './personalisation/Wallpaper';
import * as desktopDock from './personalisation/DesktopDock';
import * as topbarLauncher from './personalisation/TopbarLauncher';
import * as lockscreen from './personalisation/LockScreen';
import * as systemHub from './system/Hub';
import * as display from './system/Display';
import * as sound from './system/Sound';
import * as graphics from './system/Graphics';
import * as power from './system/Power';
import * as storage from './system/Storage';
import * as multitasking from './system/Multitasking';
import * as network from './network/Network';
import * as vpn from './network/Vpn';
import * as dnsProxy from './network/DnsProxy';
import * as hotspot from './network/Hotspot';
import * as firewall from './network/Firewall';
import * as bluetooth from './devices/Bluetooth';
import * as mouse from './devices/MouseTouchpad';
import * as keyboard from './devices/Keyboard';
import * as printers from './devices/Printers';
import * as controllers from './devices/Controllers';
import * as apps from './apps/Apps';
import * as startup from './apps/Startup';
import * as sources from './apps/Sources';
import * as iris from './iris/Iris';
import * as gaming from './gaming/Gaming';
import * as security from './security/Security';
import * as account from './account/Account';
import * as users from './account/Users';
import * as time from './time/TimeLanguage';
import * as formats from './time/Formats';
import * as accessibility from './accessibility/Accessibility';
import * as maintenance from './maintenance/Maintenance';
import * as about from './maintenance/About';

type Page = ComponentType<{ navigate: Navigate }>;

/** Every page of Settings. */
export const PAGES: Record<PageId, Page> = {
  system: systemHub.SystemHub,
  display: display.DisplayPage,
  sound: sound.SoundPage,
  graphics: graphics.GraphicsPage,
  power: power.PowerPage,
  storage: storage.StoragePage,
  multitasking: multitasking.MultitaskingPage,
  personalisation: personalisationHub.PersonalisationHub,
  theme: theme.ThemePage,
  wallpaper: wallpaper.WallpaperPage,
  'desktop-dock': desktopDock.DesktopDockPage,
  'topbar-launcher': topbarLauncher.TopbarLauncherPage,
  lockscreen: lockscreen.LockScreenPage,
  network: network.NetworkPage,
  connection: network.ConnectionPage,
  vpn: vpn.VpnPage,
  'dns-proxy': dnsProxy.DnsProxyPage,
  hotspot: hotspot.HotspotPage,
  firewall: firewall.FirewallPage,
  bluetooth: bluetooth.BluetoothPage,
  'mouse-touchpad': mouse.MouseTouchpadPage,
  'keyboard-hw': keyboard.KeyboardPage,
  printers: printers.PrintersPage,
  controllers: controllers.ControllersPage,
  apps: apps.AppsPage,
  installed: apps.InstalledAppsPage,
  defaults: apps.DefaultAppsPage,
  startup: startup.StartupPage,
  sources: sources.SourcesPage,
  iris: iris.IrisPage,
  gaming: gaming.GamingPage,
  'gaming-compat': gaming.GamingCompatPage,
  security: security.SecurityHub,
  'security-levels': security.SecurityLevelsPage,
  'device-privacy': security.DevicePrivacyPage,
  'encryption-keys': security.KeysPage,
  account: account.AccountPage,
  users: users.UsersPage,
  time: time.TimeLanguagePage,
  'region-formats': formats.FormatsPage,
  accessibility: accessibility.AccessibilityHub,
  vision: accessibility.VisionPage,
  hearing: accessibility.HearingPage,
  interaction: accessibility.InteractionPage,
  maintenance: maintenance.MaintenanceHub,
  snapshots: maintenance.SnapshotsPage,
  updates: maintenance.UpdatesPage,
  diagnostics: maintenance.DiagnosticsPage,
  about: about.AboutPage,
};

/** Everything search can find, from every page. */
export const SEARCH_ENTRIES: SearchEntry[] = [
  personalisationHub, theme, wallpaper, desktopDock, topbarLauncher, lockscreen,
  systemHub, display, sound, graphics, power, storage, multitasking,
  network, vpn, dnsProxy, hotspot, firewall,
  bluetooth, mouse, keyboard, printers, controllers,
  apps, startup, sources, iris, gaming, security, account, users, time, formats,
  accessibility, maintenance, about,
].flatMap((m) => ('SEARCH' in m ? (m.SEARCH as SearchEntry[]) : []));
