import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSettings } from '@shared/app/mount';
import { t, type TranslationKey } from '@shared/i18n';
import type { InstallerProbe } from '@shared/ipc';
import { AppFrame } from '@shared/ui/AppFrame';
import { Button } from '@shared/ui/Button';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '@shared/ui/icons';
import { initialState, checkPlan, edition, validHostname, validUsername, type InstallState } from './state';
import { DisksStage } from './stages/Disks';
import { EditionStage } from './stages/Edition';
import { IdentityStage } from './stages/Identity';
import { InstallingStage } from './stages/Installing';
import { RegionStage } from './stages/Region';
import { ReviewStage } from './stages/Review';
import { WelcomeStage } from './stages/Welcome';

const lithe = window.lithe;

interface StageDef {
  label: TranslationKey;
  tabs: TranslationKey[];
}

const STAGES: StageDef[] = [
  { label: 'inst.stage.welcome', tabs: [] },
  { label: 'inst.stage.region', tabs: ['inst.tab.language', 'inst.tab.formats', 'inst.tab.keyboard'] },
  { label: 'inst.stage.disks', tabs: ['inst.tab.guided', 'inst.tab.manual'] },
  { label: 'inst.stage.edition', tabs: ['inst.tab.edition', 'inst.tab.extras', 'inst.tab.iris'] },
  { label: 'inst.stage.identity', tabs: ['inst.tab.account', 'inst.tab.aesthetics', 'inst.tab.shell'] },
  { label: 'inst.stage.review', tabs: [] },
  { label: 'inst.stage.installing', tabs: [] },
];

interface Ctx {
  s: InstallState;
  set: (patch: Partial<InstallState>) => void;
  probe: InstallerProbe | null;
  reprobe: () => void;
  go: (stage: number, tab?: number) => void;
  tab: number;
  /** The review's "Install LitheOS" confirmation is open. */
  confirming: boolean;
  setConfirming: (v: boolean) => void;
}
const InstallContext = createContext<Ctx | null>(null);
export const useInstall = (): Ctx => useContext(InstallContext)!;

/** What keeps the user on a stage (null: they may continue). */
function blocker(stage: number, tab: number, s: InstallState, probe: InstallerProbe | null): string | null {
  if (stage === 2) {
    const disk = probe?.disks.find((d) => d.path === s.disk);
    if (!disk) return t('inst.block.disk');
    if (disk.liveMedium) return t('inst.block.liveMedium');
    if (s.mode === 'alongside' && !disk.os) return t('inst.block.alongside');
    if (s.mode === 'manual') {
      const c = checkPlan(s.plan[disk.path] ?? [], probe?.firmware === 'uefi', edition(s.edition).size);
      if (!c.root || !c.esp || !c.fits) return t('inst.block.plan');
    }
    // installing knows "erase the whole disk" only, for now (the plan screens stay to try)
    if (s.mode !== 'erase') return t('inst.block.onlyErase');
    // a disk to erase must be at least big enough for LitheOS
    if (disk.size < 20 * 1024 ** 3) return t('inst.block.tooSmall');
  }
  if (stage === 4 && tab === 0) {
    if (!s.name.trim()) return t('inst.block.name');
    if (!validUsername(s.username)) return t('inst.block.username');
    if (!validHostname(s.hostname)) return t('inst.block.hostname');
    if (s.password.length < 6) return t('inst.block.password');
    if (s.password !== s.password2) return t('inst.block.passwordMatch');
    if (s.lockMode === 'pin' && !/^\d{4,8}$/.test(s.pin)) return t('inst.block.pin');
  }
  return null;
}

/**
 * Install LitheOS: seven stages (welcome and hardware check, region and keyboard, disks,
 * edition and Iris, account and look, review, installing), with sub-tabs, a pill stepper and
 * a dotted canvas. Language, keyboard, theme, accent and dock apply live to this session;
 * the disk plan is only kept in memory. Installing itself comes later.
 */
export function InstallerApp() {
  const settings = useSettings();
  const [s, setS] = useState<InstallState>(() => ({
    ...initialState(),
    polarity: settings.theme,
    accent: settings.accent,
    dockAlign: settings.dock.position,
    dockScale: settings.dock.iconSize,
    dockBehavior: settings.dock.autoHide ? 'autohide' : 'always',
    // the look and the shell as this session has them (Settings, or an earlier visit here)
    texture: settings.wallpaper.startsWith('builtin:') ? settings.wallpaper.slice(8) : 'default',
    pattern: settings.appearance.pattern === 'none' ? 0 : settings.appearance.patternOpacity,
    glass: settings.appearance.glass,
    corners: settings.appearance.corners,
    chrome: settings.appearance.controls === 'minimal' ? 'minimal' : 'pills',
    closeBehavior: settings.windows.closeLast,
    placement: settings.windows.placement,
    launcher: settings.launcher.layout,
    desktopIcons: settings.desktop.arrange,
    clock24: settings.time.clock24,
    dateOrder: settings.time.dateFormat === 'mdy' ? 'mdy' : 'dmy',
    units: settings.time.units,
  }));
  const [probe, setProbe] = useState<InstallerProbe | null>(null);
  const [stage, setStage] = useState(0);
  const [tab, setTab] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const reprobe = () => void lithe?.installer.probe().then(setProbe);
  useEffect(reprobe, []);

  // first usable disk (not the USB stick LitheOS runs from)
  useEffect(() => {
    if (!probe || s.disk) return;
    const d = probe.disks.find((x) => !x.liveMedium);
    if (d) setS((p) => ({ ...p, disk: d.path, mode: 'erase', split: Math.round(d.size / 2) }));
  }, [probe, s.disk]);

  const set = (patch: Partial<InstallState>) => {
    setError(null);
    setS((p) => ({ ...p, ...patch }));
  };
  const go = (st: number, tb = 0) => {
    setError(null);
    setStage(st);
    setTab(tb);
  };

  const def = STAGES[stage]!;
  const next = () => {
    const b = blocker(stage, tab, s, probe);
    if (b) {
      setError(b);
      return;
    }
    // the manual partition table is only a step when manual partitioning was chosen
    if (stage === 2 && tab === 0 && s.mode !== 'manual') go(stage + 1);
    else if (tab < def.tabs.length - 1) setTab(tab + 1);
    else go(stage + 1);
  };
  const back = () => {
    if (tab > 0) setTab(tab - 1);
    else if (stage > 0) go(stage - 1, Math.max(0, STAGES[stage - 1]!.tabs.length - 1));
  };

  const ctx = useMemo<Ctx>(() => ({ s, set, probe, reprobe, go, tab, confirming, setConfirming }), [s, probe, tab, confirming]);

  const body: ReactNode = [
    <WelcomeStage key="w" />,
    <RegionStage key="r" />,
    <DisksStage key="d" onManual={() => setTab(1)} />,
    <EditionStage key="e" />,
    <IdentityStage key="i" />,
    <ReviewStage key="v" />,
    <InstallingStage key="n" />,
  ][stage];

  return (
    <InstallContext.Provider value={ctx}>
      <AppFrame title={t('app.installer')}>
        <div className="flex h-full flex-col bg-[radial-gradient(var(--lithe-dots)_1px,transparent_1px)] bg-[length:18px_18px] bg-bg">
          {/* stepper */}
          <nav className="flex shrink-0 flex-wrap items-center justify-center gap-1.5 px-6 pt-4" aria-label={t('inst.steps')}>
            {/* progress only: the pills show where you are, they don't navigate */}
            {STAGES.map((st, i) => {
              const done = i < stage;
              return (
                <span
                  key={st.label}
                  aria-current={i === stage ? 'step' : undefined}
                  className={`flex h-8 cursor-default select-none items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium ${
                    i === stage
                      ? 'border-accent bg-accent text-on-accent'
                      : done
                        ? 'border-line-strong bg-surface-solid text-text'
                        : 'border-line bg-surface-solid text-muted'
                  }`}
                >
                  <span className="tabular-nums opacity-75">{String(i + 1).padStart(2, '0')}</span>
                  {done ? <CheckIcon size={12} /> : null}
                  <span>{t(st.label)}</span>
                </span>
              );
            })}
          </nav>

          {/* sub-tabs */}
          {def.tabs.length > 0 && (
            <div className="mt-3 flex shrink-0 justify-center" role="tablist">
              <div className="inline-flex rounded-full border border-line bg-surface-solid p-0.5">
                {def.tabs.map((k, i) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={i === tab}
                    onClick={() => setTab(i)}
                    className={`h-7 rounded-full px-3.5 text-[12px] font-medium ${i === tab ? 'bg-selection text-text' : 'text-muted hover:text-text'}`}
                  >
                    <span className="mr-1 tabular-nums opacity-60">
                      {String(stage + 1).padStart(2, '0')}.{i + 1}
                    </span>
                    {t(k)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <main className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1000px] px-8 py-6">{body}</div>
          </main>

          {stage < 6 && (
            <footer className="flex shrink-0 items-center gap-3 border-t border-line bg-surface-solid px-6 py-3">
              <Button onClick={back} disabled={stage === 0 && tab === 0}>
                <ChevronLeftIcon size={14} /> {t('inst.back')}
              </Button>
              <span className="min-w-0 flex-1 truncate text-center text-[12px] text-danger">{error ?? ''}</span>
              {stage < 5 ? (
                <Button variant="primary" onClick={next}>
                  {t('inst.continue')} <ChevronRightIcon size={14} />
                </Button>
              ) : (
                <Button variant="primary" onClick={() => setConfirming(true)}>
                  {t('inst.review.install')}
                </Button>
              )}
            </footer>
          )}
        </div>
      </AppFrame>
    </InstallContext.Provider>
  );
}
