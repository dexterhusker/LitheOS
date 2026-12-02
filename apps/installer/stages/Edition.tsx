import { useState, type ReactNode } from 'react';
import { useTopic } from '@shared/app/hooks';
import { getLanguage, t, type TranslationKey } from '@shared/i18n';
import type { NetworkState } from '@shared/ipc';
import { ChevronRightIcon, MemoryIcon, MonitorIcon, PackageIcon, SparkleIcon } from '@shared/ui/icons';
import { Select } from '@shared/ui/Select';
import { Toggle } from '@shared/ui/Toggle';
import { useInstall } from '../InstallerApp';
import { compatOf, IRIS_TIERS, irisTierInfo, recommendTier, type IrisTierId } from '@shared/iris';
import { bytes, edition, EDITIONS, irisHardware, irisModel, LEVEL_KEYS, MAX_GROUPS, type Edition } from '../state';
import { ChoiceCard, Later, LevelPill, Panel, PanelTitle, StageTitle } from '../ui';

const lithe = window.lithe;

const k = (s: string) => s as TranslationKey;

/** 04 — Edition, optional extras, Iris. */
export function EditionStage() {
  const { tab } = useInstall();
  if (tab === 0) return <Editions />;
  if (tab === 1) return <Extras />;
  return <Iris />;
}

function Editions() {
  const { s, set } = useInstall();
  const pick = (id: Edition) => {
    const e = edition(id);
    // Light: solid surfaces (no glass) to save memory and graphics power
    set({ edition: id, addons: [], irisPulse: e.pulse, iris: e.iris === 'default', irisTier: 'auto', securityLevel: null, ...(id === 'light' ? { glass: 0 } : {}) });
    if (id === 'light') lithe?.settings.set({ appearance: { glass: 0 } });
  };
  return (
    <>
      <StageTitle title={t('inst.edition.title')} subtitle={t('inst.edition.subtitle')} />
      <div className="grid grid-cols-3 gap-3">
        {EDITIONS.map((e) => (
          <ChoiceCard key={e.id} selected={s.edition === e.id} onClick={() => pick(e.id)} className="min-h-[190px]">
            <span className="text-[16px] font-semibold">LitheOS {t(k(`inst.edition.${e.id}`))}</span>
            <span className="mt-1 text-[12px] leading-snug text-muted">{t(k(`inst.edition.${e.id}.for`))}</span>
            <span className="mt-3 flex flex-wrap items-center gap-1.5">
              <LevelPill level={e.level} label={t(LEVEL_KEYS[e.level]!)} />
              <span className="text-[11px] text-muted">{t('inst.edition.size', { size: e.size })}</span>
            </span>
            <span className="mt-3 flex flex-wrap gap-1">
              {e.apps.map((a) => (
                <span key={a} className="rounded-full bg-control px-2 py-0.5 text-[11px] text-text">
                  {a}
                </span>
              ))}
            </span>
          </ChoiceCard>
        ))}
      </div>
      <Panel className="mt-3">
        <PanelTitle icon={<PackageIcon size={16} />} extra={<Toggle label={t('inst.empty.title')} checked={s.installEmpty} onChange={(installEmpty) => set({ installEmpty })} />}>
          {t('inst.empty.title')}
        </PanelTitle>
        <p className="text-[12px] leading-snug text-muted">{t('inst.empty.desc')}</p>
      </Panel>
      <p className="mt-3 text-[12px] leading-snug text-muted">{t(s.installEmpty ? 'inst.empty.later' : 'inst.edition.later')}</p>
    </>
  );
}

function Addon({ id, on, toggle }: { id: string; on: boolean; toggle: () => void }) {
  return (
    <label className="flex cursor-default items-start gap-3 rounded-[10px] px-3 py-2.5 hover:bg-hover">
      <input type="checkbox" checked={on} onChange={toggle} className="mt-0.5 accent-[var(--lithe-accent)]" />
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-text">{t(k(`inst.addon.${id}`))}</span>
        <span className="block text-[12px] leading-snug text-muted">{t(k(`inst.addon.${id}.desc`))}</span>
      </span>
    </label>
  );
}

function Extras() {
  const { s, set } = useInstall();
  const [open, setOpen] = useState<string | null>('home');
  const toggle = (id: string) => set({ addons: s.addons.includes(id) ? s.addons.filter((a) => a !== id) : [...s.addons, id] });
  const e = edition(s.edition);
  return (
    <>
      <StageTitle title={t('inst.extras.title')} subtitle={t('inst.extras.subtitle', { edition: `LitheOS ${t(k(`inst.edition.${e.id}`))}` })} />
      <Panel>
        <PanelTitle icon={<PackageIcon size={16} />} extra={<Later />}>
          {t('inst.extras.packs')}
        </PanelTitle>
        {e.id !== 'max' ? (
          <div className="grid grid-cols-2 gap-1">
            {e.addons.map((id) => (
              <Addon key={id} id={id} on={s.addons.includes(id)} toggle={() => toggle(id)} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {MAX_GROUPS.map((g) => (
              <div key={g.from} className="rounded-[10px] border border-line">
                <button
                  type="button"
                  onClick={() => setOpen(open === g.from ? null : g.from)}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] font-semibold"
                >
                  <ChevronRightIcon size={13} className={`transition-transform ${open === g.from ? 'rotate-90' : ''}`} />
                  <span className="flex-1">{t('inst.extras.from', { edition: t(k(`inst.edition.${g.from}`)) })}</span>
                  <span className="text-[12px] font-normal text-muted">
                    {g.addons.filter((a) => s.addons.includes(a)).length}/{g.addons.length}
                  </span>
                </button>
                {open === g.from && (
                  <div className="grid grid-cols-2 gap-1 px-1 pb-2">
                    {g.addons.map((id) => (
                      <Addon key={id} id={id} on={s.addons.includes(id)} toggle={() => toggle(id)} />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

/** One of Iris's two parts: what it is, and whether to install it. */
function IrisPart({ title, text, on, disabled, onChange, children }: { title: string; text: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void; children?: ReactNode }) {
  return (
    <Panel className="mt-3 first:mt-0">
      <PanelTitle icon={<SparkleIcon size={16} />} extra={<Toggle label={title} checked={on} disabled={disabled} onChange={onChange} />}>
        {title}
      </PanelTitle>
      <p className="text-[12px] leading-snug text-muted">{text}</p>
      {children}
    </Panel>
  );
}

function Iris() {
  const { s, set, probe } = useInstall();
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const lang = getLanguage();
  const e = edition(s.edition);
  const locked = e.iris === 'locked';
  const full = s.iris && !locked;
  const hw = irisHardware(probe);
  const auto = recommendTier(hw);
  const shown: IrisTierId | null = s.irisTier === 'auto' ? auto : s.irisTier;
  const model = irisModel(s, probe);
  const level = s.securityLevel ?? e.level;
  const compat = (id: IrisTierId) => {
    const c = compatOf(id, hw);
    const size = bytes(irisTierInfo(id).size, lang);
    if (c === 'heavy') return t(hw.vram >= irisTierInfo(id).size ? 'settings.iris.compat.heavy.vram' : 'settings.iris.compat.heavy.ram', { size });
    return t(k(`settings.iris.compat.${c}`));
  };
  return (
    <>
      <StageTitle title={t('inst.iris.title')} subtitle={t('inst.iris.subtitle')} />
      <IrisPart title={t('inst.iris.pulse')} text={t('inst.iris.pulse.desc')} on={s.irisPulse} onChange={(irisPulse) => set({ irisPulse })} />
      <IrisPart
        title={t('inst.iris.full')}
        text={t(locked ? 'inst.iris.lockedLight' : 'inst.iris.full.desc')}
        on={full}
        disabled={locked}
        onChange={(iris) => set({ iris })}
      >
        {full && (
          <>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <div className="flex items-center gap-2 rounded-[10px] bg-control px-3 py-2.5 text-[13px]">
                <MemoryIcon size={16} className="text-accent" /> {probe ? bytes(probe.memory, lang) : '—'} RAM
              </div>
              <div className="flex items-center gap-2 rounded-[10px] bg-control px-3 py-2.5 text-[13px]">
                <MonitorIcon size={16} className="text-accent" /> {hw.vram ? `${bytes(hw.vram, lang)} VRAM` : t('inst.welcome.sharedMemory')}
              </div>
              <Select
                label={t('inst.iris.model')}
                value={s.irisTier}
                options={[
                  { value: 'auto', label: auto ? t('inst.iris.auto', { tier: irisTierInfo(auto).name }) : t('inst.iris.auto.none') },
                  ...IRIS_TIERS.map((x) => ({ value: x.id, label: `${x.name} · ${bytes(x.size, lang)}` })),
                ]}
                onChange={(v) => set({ irisTier: v as IrisTierId | 'auto' })}
              />
            </div>
            {shown ? (
              <>
                <p className="mt-3 text-[13px] font-medium">
                  {irisTierInfo(shown).name} · {compat(shown)}
                  {shown === auto && <span className="ml-2 text-accent">{t('settings.iris.recommended')}</span>}
                </p>
                <p className="text-[12px] leading-snug text-muted">
                  {t(k(`settings.iris.tier.${shown}`))} ({irisTierInfo(shown).base})
                </p>
              </>
            ) : (
              <p className="mt-3 text-[12px] leading-snug text-warning">{t('inst.iris.noneFits')}</p>
            )}
            {model && level < 4 && <p className="mt-2 text-[12px] text-muted">{t('inst.iris.download', { size: bytes(irisTierInfo(model).size, lang) })}</p>}
            {level === 3 && <p className="mt-1 text-[12px] text-muted">{t('inst.iris.level3')}</p>}
            {level === 4 && <p className="mt-2 text-[12px] text-warning">{t('inst.iris.offlineLevel', { level })}</p>}
            {!net?.connection && <p className="mt-2 text-[12px] text-warning">{t('inst.iris.offline')}</p>}
          </>
        )}
      </IrisPart>
      {level === 5 && <p className="mt-3 text-[12px] text-warning">{t('inst.iris.level5')}</p>}
      <p className="mt-3 text-[12px] text-muted">{t('inst.iris.reassure')}</p>
    </>
  );
}
