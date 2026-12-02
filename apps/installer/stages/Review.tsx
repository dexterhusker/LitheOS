import type { ReactNode } from 'react';
import { getLanguage, t, type TranslationKey } from '@shared/i18n';
import { Button } from '@shared/ui/Button';
import { DriveIcon, GlobeIcon, KeyboardIcon, PackageIcon, ShieldIcon, SparkleIcon, BrushIcon } from '@shared/ui/icons';
import { useInstall } from '../InstallerApp';
import { irisTierInfo } from '@shared/iris';
import { bytes, edition, GB, irisModel, LEVEL_KEYS, planOf } from '../state';
import { LevelPill, Panel, PanelTitle, StageTitle } from '../ui';

const k = (s: string) => s as TranslationKey;

interface Op {
  text: string;
  tone: 'danger' | 'warning' | 'normal';
}

/** What the install would do to the disk, in words (the confirmation lists the same). */
export function useDiskOps(): { disk: string; ops: Op[]; boot: string } {
  const { s, probe } = useInstall();
  const lang = getLanguage();
  const d = probe?.disks.find((x) => x.path === s.disk);
  const uefi = probe?.firmware === 'uefi';
  if (!d) return { disk: '—', ops: [], boot: '—' };
  const ops: Op[] = [];
  if (s.mode === 'erase') {
    ops.push({ text: t('inst.review.op.erase', { disk: `${d.model} (${d.path})` }), tone: 'danger' });
    if (uefi) ops.push({ text: t('inst.review.op.esp'), tone: 'normal' });
    ops.push({ text: t('inst.review.op.root', { fs: s.fs, size: bytes(d.size - (uefi ? 0.5 * GB : 0), lang) }), tone: 'normal' });
  } else if (s.mode === 'alongside') {
    const win = d.partitions.filter((p) => p.os === 'windows' && p.kind === 'data').sort((a, b) => b.size - a.size)[0];
    if (win) ops.push({ text: t('inst.review.op.shrink', { part: win.path, size: bytes(win.size + d.free - s.split, lang) }), tone: 'warning' });
    ops.push({ text: t('inst.review.op.root', { fs: s.fs, size: bytes(s.split, lang) }), tone: 'normal' });
    ops.push({ text: t('inst.review.op.reuseEsp'), tone: 'normal' });
  } else {
    const plan = s.plan[d.path] ?? planOf(d);
    const before = new Set(d.partitions.map((p) => p.path));
    const kept = new Set(plan.filter((p) => p.device).map((p) => p.device!));
    for (const p of before) if (!kept.has(p)) ops.push({ text: t('inst.review.op.delete', { part: p }), tone: 'danger' });
    for (const p of plan) {
      if (p.fs === 'free') continue;
      if (!p.existing) ops.push({ text: t('inst.review.op.create', { fs: p.fs, size: bytes(p.size, lang), mount: p.mount || '—' }), tone: 'normal' });
      else if (p.format) ops.push({ text: t('inst.review.op.format', { part: p.device!, fs: p.fs }), tone: 'danger' });
      else if (p.mount) ops.push({ text: t('inst.review.op.use', { part: p.device!, mount: p.mount }), tone: 'normal' });
    }
  }
  if (s.encrypt) ops.push({ text: t('inst.review.op.luks'), tone: 'normal' });
  return { disk: `${d.model} (${d.path})`, ops, boot: uefi ? t('inst.review.bootUefi') : t('inst.review.bootBios', { disk: d.path }) };
}

/** 06 — Review: six cards; "Install LitheOS" asks once more, listing the disk changes. */
export function ReviewStage() {
  const { s, go, probe, confirming: confirm, setConfirming: setConfirm } = useInstall();
  const { disk, ops, boot } = useDiskOps();
  const e = edition(s.edition);
  const level = s.securityLevel ?? e.level;
  const model = irisModel(s, probe);

  return (
    <>
      <StageTitle title={t('inst.review.title')} subtitle={t('inst.review.subtitle')} />
      <div className="grid grid-cols-3 gap-3">
        <Card icon={<DriveIcon size={16} />} title={t('inst.review.storage')} onEdit={() => go(2)} wide>
          <Item label={t('inst.review.drive')}>{disk}</Item>
          <ul className="mt-1 flex flex-col gap-0.5">
            {ops.map((o) => (
              <li key={o.text} className={`text-[12px] ${o.tone === 'danger' ? 'text-danger' : o.tone === 'warning' ? 'text-warning' : 'text-text'}`}>
                • {o.text}
              </li>
            ))}
          </ul>
          <Item label={t('inst.review.boot')}>{boot}</Item>
          <Item label={t('inst.review.encryption')}>{s.encrypt ? 'LUKS2' : t('common.off')}</Item>
        </Card>
        <Card icon={<PackageIcon size={16} />} title={t('inst.review.edition')} onEdit={() => go(3)}>
          <Item label={t('inst.review.edition')}>LitheOS {t(k(`inst.edition.${e.id}`))}</Item>
          <Item label={t('inst.empty.title')}>{s.installEmpty ? t('common.on') : t('common.off')}</Item>
          <Item label={t('inst.review.addons')}>{s.addons.length ? s.addons.map((a) => t(k(`inst.addon.${a}`))).join(', ') : t('inst.review.none')}</Item>
        </Card>
        <Card icon={<SparkleIcon size={16} />} title="Iris" onEdit={() => go(3, 2)}>
          <Item label={t('inst.iris.pulse')}>{s.irisPulse ? t('common.on') : t('common.off')}</Item>
          <Item label={t('inst.iris.full')}>{s.iris && e.iris !== 'locked' ? t('common.on') : t('common.off')}</Item>
          {model && level < 4 && (
            <Item label={t('inst.iris.model')}>
              {irisTierInfo(model).name} · {bytes(irisTierInfo(model).size, getLanguage())}
            </Item>
          )}
        </Card>
        <Card icon={<ShieldIcon size={16} />} title={t('inst.review.account')} onEdit={() => go(4)}>
          <Item label={t('inst.account.username')}>
            {s.username} · /home/{s.username}
          </Item>
          <Item label={t('inst.account.hostname')}>{s.hostname}</Item>
          <Item label={t('inst.account.lockMode')}>{t(k(`inst.account.lock.${s.lockMode}`))}</Item>
          <Item label="Timeshift">{s.timeshift ? t('common.on') : t('common.off')}</Item>
          <div className="mt-1">
            <LevelPill level={level} label={t(LEVEL_KEYS[level]!)} />
          </div>
        </Card>
        <Card icon={<GlobeIcon size={16} />} title={t('inst.review.region')} onEdit={() => go(1)}>
          <Item label={t('inst.tab.language')}>{new Intl.DisplayNames([getLanguage()], { type: 'language' }).of(getLanguage())}</Item>
          <Item label={t('inst.review.timezone')}>{s.zone?.replace(/_/g, ' ') ?? '—'}</Item>
          <Item label={t('inst.review.formats')}>
            {s.clock24 ? '24 h' : '12 h'} · {s.dateOrder === 'dmy' ? 'DD/MM/YYYY' : 'MM/DD/YYYY'} · {s.units === 'metric' ? '°C · km' : '°F · mi'}
          </Item>
          <Item label={t('inst.tab.keyboard')}>
            <span className="inline-flex items-center gap-1">
              <KeyboardIcon size={12} /> {s.keyboard.label}
            </span>
          </Item>
        </Card>
        <Card icon={<BrushIcon size={16} />} title={t('inst.review.look')} onEdit={() => go(4, 1)}>
          <Item label={t('inst.look.polarity')}>{t(s.polarity === 'dark' ? 'common.theme.dark' : 'common.theme.light')}</Item>
          <Item label={t('inst.look.accent')}>{s.accent.startsWith('#') ? s.accent : t(k(`accent.${s.accent}`))}</Item>
          <Item label={t('inst.shell.dockAlign')}>{t(k(`settings.personal.dock.${s.dockAlign}`))}</Item>
          <Item label={t('inst.shell.chrome')}>{s.chrome === 'pills' ? 'Lithe Pills' : t('inst.shell.chrome.minimal')}</Item>
        </Card>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-scrim" onClick={() => setConfirm(false)}>
          <div className="w-[520px] rounded-[14px] border border-line bg-surface-solid p-5 shadow-panel" onClick={(ev) => ev.stopPropagation()}>
            <h2 className="text-[16px] font-semibold">{t('inst.review.confirm.title')}</h2>
            <p className="mt-1 text-[13px] text-muted">{t('inst.review.confirm.message')}</p>
            <ul className="mt-3 flex flex-col gap-1 rounded-[10px] bg-control p-3">
              {ops.map((o) => (
                <li key={o.text} className={`text-[12px] ${o.tone === 'danger' ? 'font-semibold text-danger' : o.tone === 'warning' ? 'text-warning' : 'text-text'}`}>
                  • {o.text}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <Button onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirm(false);
                  go(6);
                }}
              >
                {t('inst.review.install')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Card({ icon, title, onEdit, children }: { icon: ReactNode; title: string; onEdit: () => void; wide?: boolean; children: ReactNode }) {
  return (
    <Panel>
      <PanelTitle
        icon={icon}
        extra={
          <button type="button" onClick={onEdit} className="text-[12px] font-medium text-accent hover:underline">
            {t('inst.review.edit')}
          </button>
        }
      >
        {title}
      </PanelTitle>
      <div className="flex flex-col gap-1">{children}</div>
    </Panel>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="text-[12px] leading-snug">
      <span className="text-muted">{label}: </span>
      <span className="text-text">{children}</span>
    </p>
  );
}
