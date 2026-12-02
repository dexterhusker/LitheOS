import type { TranslationKey } from '@shared/i18n';

/**
 * Settings' map: the 12 categories of the sidebar, their pages, and everything search can
 * find. Page modules add their own rows to the search (SearchEntry lists next to the rows
 * they describe), so a row and its search entry are written in one place.
 */

export const CATEGORY_IDS = [
  'system', 'personalisation',
  'network', 'bluetooth', 'apps',
  'iris', 'gaming',
  'security', 'account', 'time', 'accessibility',
  'maintenance',
] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];

/** Pages inside a category, with the category they belong to. */
export const SUB_PAGES = {
  display: 'system',
  sound: 'system',
  graphics: 'system',
  power: 'system',
  storage: 'system',
  multitasking: 'system',
  theme: 'personalisation',
  wallpaper: 'personalisation',
  'desktop-dock': 'personalisation',
  'topbar-launcher': 'personalisation',
  lockscreen: 'personalisation',
  connection: 'network',
  vpn: 'network',
  'dns-proxy': 'network',
  hotspot: 'network',
  firewall: 'network',
  'mouse-touchpad': 'bluetooth',
  'keyboard-hw': 'bluetooth',
  printers: 'bluetooth',
  controllers: 'bluetooth',
  installed: 'apps',
  defaults: 'apps',
  startup: 'apps',
  sources: 'apps',
  'gaming-compat': 'gaming',
  'security-levels': 'security',
  'device-privacy': 'security',
  'encryption-keys': 'security',
  users: 'account',
  'region-formats': 'time',
  vision: 'accessibility',
  hearing: 'accessibility',
  interaction: 'accessibility',
  snapshots: 'maintenance',
  updates: 'maintenance',
  diagnostics: 'maintenance',
  about: 'maintenance',
} as const satisfies Record<string, CategoryId>;

export type SubPageId = keyof typeof SUB_PAGES;
export type PageId = CategoryId | SubPageId;

export const ALL_PAGES = new Set<string>([...CATEGORY_IDS, ...Object.keys(SUB_PAGES)]);
export const isPage = (v: string): v is PageId => ALL_PAGES.has(v);

export const categoryOf = (p: PageId): CategoryId => (p in SUB_PAGES ? SUB_PAGES[p as SubPageId] : (p as CategoryId));
export const parentOf = (p: PageId): CategoryId | null => (p in SUB_PAGES ? SUB_PAGES[p as SubPageId] : null);

/** The title of each page (sidebar, breadcrumb, search results). */
export const PAGE_LABEL: Record<PageId, TranslationKey> = {
  system: 'settings.system',
  personalisation: 'settings.personalisation',
  network: 'settings.network',
  bluetooth: 'settings.devices',
  apps: 'settings.apps',
  iris: 'settings.iris',
  gaming: 'settings.gaming',
  security: 'settings.security',
  account: 'settings.account',
  time: 'settings.time',
  accessibility: 'settings.accessibility',
  maintenance: 'settings.maintenance',
  display: 'settings.display',
  sound: 'settings.sound',
  graphics: 'settings.graphics',
  power: 'settings.power',
  storage: 'settings.storage',
  multitasking: 'settings.multitasking',
  theme: 'settings.page.theme',
  wallpaper: 'settings.personal.wallpaper',
  'desktop-dock': 'settings.page.desktopDock',
  'topbar-launcher': 'settings.page.topbarLauncher',
  lockscreen: 'settings.page.lockscreen',
  connection: 'settings.network.details',
  vpn: 'settings.page.vpn',
  'dns-proxy': 'settings.page.dnsProxy',
  hotspot: 'settings.page.hotspot',
  firewall: 'settings.page.firewall',
  'mouse-touchpad': 'settings.page.mouse',
  'keyboard-hw': 'settings.page.keyboard',
  printers: 'settings.page.printers',
  controllers: 'settings.page.controllers',
  installed: 'settings.apps.installed',
  defaults: 'settings.apps.defaults',
  startup: 'settings.page.startup',
  sources: 'settings.page.sources',
  'gaming-compat': 'settings.page.gamingCompat',
  'security-levels': 'settings.page.securityLevels',
  'device-privacy': 'settings.page.devicePrivacy',
  'encryption-keys': 'settings.page.keys',
  users: 'settings.page.users',
  'region-formats': 'settings.page.formats',
  vision: 'settings.page.vision',
  hearing: 'settings.page.hearing',
  interaction: 'settings.page.interaction',
  snapshots: 'settings.page.snapshots',
  updates: 'settings.page.updates',
  diagnostics: 'settings.page.diagnostics',
  about: 'settings.about',
};

/** Something search can find: a page, or one row of it (`anchor`). */
export interface SearchEntry {
  page: PageId;
  anchor?: string;
  label: TranslationKey;
  /** Shown under the result; also searched. */
  desc?: TranslationKey;
  /** Other words people might type (a comma list in each language). */
  kw?: TranslationKey;
}

/** Navigate to a page, optionally to one row of it (scrolled to and highlighted). */
export type Navigate = (page: PageId, anchor?: string) => void;
