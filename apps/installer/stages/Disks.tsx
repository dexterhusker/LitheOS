import { useEffect, useRef, useState } from 'react';
import { getLanguage, t } from '@shared/i18n';
import type { DiskInfo } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { CheckIcon, CloseIcon, DriveIcon, LockIcon, PlusIcon, RestoreIcon, ShieldIcon, TrashIcon } from '@shared/ui/icons';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { useInstall } from '../InstallerApp';
import { bytes, checkPlan, edition, GB, planOf, type PlanPart } from '../state';
import { ChoiceCard, Later, Panel, PanelTitle, Pills, StageTitle } from '../ui';

const lithe = window.lithe;

/** 03 — Disks: which drive, how (erase, alongside, manual), encryption. Nothing is written here. */
export function DisksStage({ onManual }: { onManual: () => void }) {
  const { tab } = useInstall();
  return (
    <>
      <DriveSelector />
      {tab === 0 ? <Guided onManual={onManual} /> : <Manual />}
    </>
  );
}

function useDisk(): DiskInfo | null {
  const { s, probe } = useInstall();
  return probe?.disks.find((d) => d.path === s.disk) ?? null;
}

// ------------------------------------------------------------------ drive + map

const SEGMENT: Record<string, string> = {
  esp: 'bg-[var(--lithe-part-system)]',
  reserved: 'bg-[var(--lithe-part-reserved)]',
  recovery: 'bg-[var(--lithe-part-reserved)]',
  swap: 'bg-[var(--lithe-part-swap)]',
  windows: 'bg-[var(--lithe-part-windows)]',
  linux: 'bg-[var(--lithe-part-linux)]',
  lithe: 'bg-accent',
  data: 'bg-[var(--lithe-part-data)]',
  free: 'bg-transparent',
};

interface Segment {
  key: string;
  size: number;
  tone: keyof typeof SEGMENT;
  label: string;
  sub?: string;
  locked?: boolean;
}

/** A disk as a bar: one block per partition, sized by space. */
export function DiskBar({ segments, total, height = 44 }: { segments: Segment[]; total: number; height?: number }) {
  const lang = getLanguage();
  return (
    <div className="flex w-full overflow-hidden rounded-[10px] border border-line bg-control" style={{ height }}>
      {segments.map((seg) => (
        <div
          key={seg.key}
          className={`relative flex min-w-[6px] flex-col justify-center overflow-hidden border-r border-surface-solid px-2 text-[11px] leading-tight text-white last:border-r-0 ${SEGMENT[seg.tone]} ${
            seg.tone === 'free' ? 'bg-[repeating-linear-gradient(135deg,var(--lithe-hover)_0_6px,transparent_6px_12px)] !text-muted' : ''
          }`}
          style={{ flexGrow: Math.max(seg.size / total, 0.01), flexBasis: 0 }}
          data-tip={`${seg.label} · ${bytes(seg.size, lang)}${seg.sub ? ` · ${seg.sub}` : ''}`}
        >
          <span className="flex items-center gap-1 truncate font-semibold">
            {seg.locked && <LockIcon size={10} />}
            {seg.label}
          </span>
          <span className="truncate opacity-85">{bytes(seg.size, lang)}</span>
        </div>
      ))}
    </div>
  );
}

function currentSegments(d: DiskInfo): Segment[] {
  const segs: Segment[] = d.partitions.map((p) => ({
    key: p.path,
    size: p.size,
    tone: p.kind === 'data' ? (p.os ?? 'data') : p.kind,
    label: p.kind === 'esp' ? 'EFI' : p.os === 'windows' ? 'Windows' : p.label || p.fstype || p.path.replace('/dev/', ''),
    sub: [p.path, p.fstype].filter(Boolean).join(' · '),
  }));
  if (d.free > GB / 2) segs.push({ key: 'free', size: d.free, tone: 'free', label: t('inst.disks.free') });
  return segs;
}

function DriveSelector() {
  const { s, set, probe, reprobe } = useInstall();
  const d = useDisk();
  const lang = getLanguage();
  const describe = (x: DiskInfo) =>
    `${x.model} (${x.path}) · ${bytes(x.size, lang)}${
      x.liveMedium ? ` — ${t('inst.disks.liveMedium')}` : x.os === 'windows' ? ` — ${t('inst.disks.hasWindows')}` : x.os === 'linux' ? ` — ${t('inst.disks.hasLinux')}` : ''
    }`;
  return (
    <Panel className="mb-4">
      <PanelTitle icon={<DriveIcon size={16} />} extra={<Button onClick={reprobe}>{t('inst.disks.refresh')}</Button>}>
        {t('inst.disks.target')}
      </PanelTitle>
      <div className="mb-3">
        <Select
          label={t('inst.disks.target')}
          wide
          value={s.disk}
          placeholder={t('inst.disks.none')}
          options={(probe?.disks ?? []).map((x) => ({ value: x.path, label: describe(x) }))}
          onChange={(v) => {
            const disk = probe?.disks.find((x) => x.path === v);
            set({ disk: v, mode: 'erase', split: Math.round((disk?.size ?? 0) / 2) });
          }}
        />
      </div>
      {d && <DiskBar segments={currentSegments(d)} total={d.size} />}
      {d?.liveMedium && <p className="mt-2 text-[12px] text-danger">{t('inst.block.liveMedium')}</p>}
    </Panel>
  );
}

// ------------------------------------------------------------------ 03.1 guided

function Guided({ onManual }: { onManual: () => void }) {
  const { s, set, probe } = useInstall();
  const d = useDisk();
  const lang = getLanguage();
  const uefi = probe?.firmware === 'uefi';
  return (
    <>
      <StageTitle title={t('inst.disks.title')} subtitle={t('inst.disks.subtitle')} />
      <div className="grid grid-cols-3 gap-3">
        <ChoiceCard selected={s.mode === 'erase'} onClick={() => set({ mode: 'erase' })}>
          <span className="text-[14px] font-semibold">{t('inst.disks.erase')}</span>
          <span className="mt-1 text-[12px] leading-snug text-muted">{t(uefi ? 'inst.disks.erase.desc' : 'inst.disks.erase.descBios')}</span>
        </ChoiceCard>
        <ChoiceCard selected={s.mode === 'alongside'} disabled={!d?.os} onClick={() => set({ mode: 'alongside' })}>
          <span className="flex items-center gap-2 text-[14px] font-semibold">
            {t('inst.disks.alongside')} <Later />
          </span>
          <span className="mt-1 text-[12px] leading-snug text-muted">{d?.os ? t('inst.disks.alongside.desc') : t('inst.disks.alongside.none')}</span>
        </ChoiceCard>
        <ChoiceCard
          selected={s.mode === 'manual'}
          onClick={() => {
            set({ mode: 'manual' });
            onManual();
          }}
        >
          <span className="flex items-center gap-2 text-[14px] font-semibold">
            {t('inst.disks.manual')} <Later />
          </span>
          <span className="mt-1 text-[12px] leading-snug text-muted">{t('inst.disks.manual.desc')}</span>
        </ChoiceCard>
      </div>

      {d && s.mode === 'erase' && (
        <Panel className="mt-3">
          <PanelTitle>{t('inst.disks.result')}</PanelTitle>
          <DiskBar
            total={d.size}
            segments={[
              ...(uefi ? [{ key: 'esp', size: 0.5 * GB, tone: 'esp' as const, label: 'EFI', sub: 'FAT32 · /boot/efi' }] : []),
              { key: 'root', size: d.size - (uefi ? 0.5 * GB : 0), tone: 'lithe', label: s.volumeLabel || 'LitheOS', sub: `${s.fs} · /`, locked: s.encrypt },
            ]}
          />
          <p className="mt-2 text-[12px] text-danger">{t('inst.disks.erase.warning', { disk: d.model })}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              {t('inst.disks.volumeLabel')}
              <TextField value={s.volumeLabel} maxLength={16} onChange={(e) => set({ volumeLabel: e.target.value })} aria-label={t('inst.disks.volumeLabel')} />
            </label>
            <div className="flex flex-col gap-1 text-[12px] text-muted">
              {t('inst.disks.filesystem')}
              <Pills
                value={s.fs}
                onChange={(v) => set({ fs: v })}
                options={[
                  { value: 'ext4', label: 'ext4' },
                  { value: 'btrfs', label: `btrfs · ${t('inst.later')}`, disabled: true },
                ]}
              />
            </div>
          </div>
          <p className="mt-2 text-[12px] text-muted">{t('inst.disks.zram')}</p>
        </Panel>
      )}

      {d && s.mode === 'alongside' && d.os && <Alongside d={d} />}

      <Panel className="mt-3">
        <PanelTitle
          icon={<ShieldIcon size={16} />}
          extra={
            <span className="flex items-center gap-2">
              <Later />
              <Toggle label={t('inst.disks.encrypt')} checked={false} disabled onChange={() => undefined} />
            </span>
          }
        >
          {t('inst.disks.encrypt')}
        </PanelTitle>
        <p className="text-[12px] text-muted">{t('inst.disks.encrypt.desc')}</p>
        {s.encrypt && (
          <div className="mt-3 flex flex-col gap-2">
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={s.sameAsUser} onChange={(e) => set({ sameAsUser: e.target.checked })} className="accent-[var(--lithe-accent)]" />
              {t('inst.disks.encrypt.same')}
            </label>
            {!s.sameAsUser && (
              <div className="grid grid-cols-2 gap-2">
                <TextField reveal value={s.passphrase} onChange={(e) => set({ passphrase: e.target.value })} placeholder={t('inst.disks.passphrase')} aria-label={t('inst.disks.passphrase')} />
                <TextField
                  reveal
                  value={s.passphrase2}
                  invalid={!!s.passphrase2 && s.passphrase2 !== s.passphrase}
                  onChange={(e) => set({ passphrase2: e.target.value })}
                  placeholder={t('inst.disks.passphrase2')}
                  aria-label={t('inst.disks.passphrase2')}
                />
              </div>
            )}
            <p className="text-[12px] text-muted">{t('inst.disks.encrypt.note', { size: bytes(8 * 1024 ** 2, lang) })}</p>
          </div>
        )}
      </Panel>
      <p className="mt-3 text-center text-[12px] text-muted">{t('inst.disks.nothingWritten')}</p>
    </>
  );
}

/** Dual boot: a handle splits the Windows partition and the new LitheOS one. */
function Alongside({ d }: { d: DiskInfo }) {
  const { s, set } = useInstall();
  const lang = getLanguage();
  const bar = useRef<HTMLDivElement>(null);
  const win = d.partitions.filter((p) => p.os === 'windows' && p.kind === 'data').sort((a, b) => b.size - a.size)[0];
  const winSize = (win?.size ?? 0) + d.free;
  const minLithe = (edition(s.edition).size + 15) * GB;
  const minWin = Math.max(40 * GB, (win?.size ?? 0) * 0.25);
  const maxLithe = Math.max(minLithe, winSize - minWin);
  const lithe = Math.min(maxLithe, Math.max(minLithe, s.split || winSize / 2));
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const r = bar.current?.getBoundingClientRect();
      if (!r) return;
      const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      set({ split: Math.round(Math.min(maxLithe, Math.max(minLithe, winSize * (1 - frac)))) });
    };
    const up = () => setDrag(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [drag, maxLithe, minLithe, winSize]);

  const winPart = winSize - lithe;
  const left = (winPart / winSize) * 100;
  return (
    <Panel className="mt-3">
      <PanelTitle>{t('inst.disks.split')}</PanelTitle>
      <div ref={bar} className="relative h-[54px] touch-none select-none">
        <div className="absolute inset-0 flex overflow-hidden rounded-[10px] border border-line">
          <div className="flex flex-col justify-center bg-[var(--lithe-part-windows)] px-3 text-[12px] text-white" style={{ width: `${left}%` }}>
            <span className="font-semibold">Windows</span>
            <span className="opacity-85">{bytes(winPart, lang)}</span>
          </div>
          <div className="flex flex-1 flex-col items-end justify-center bg-accent px-3 text-[12px] text-on-accent">
            <span className="flex items-center gap-1 font-semibold">
              {s.encrypt && <LockIcon size={10} />}LitheOS
            </span>
            <span className="opacity-85">{bytes(lithe, lang)}</span>
          </div>
        </div>
        <button
          type="button"
          aria-label={t('inst.disks.split')}
          onPointerDown={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onKeyDown={(e) => {
            const step = 5 * GB * (e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0);
            if (step) set({ split: Math.min(maxLithe, Math.max(minLithe, lithe + step)) });
          }}
          className="absolute top-1/2 flex h-[64px] w-4 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border border-line-strong bg-surface-solid shadow-panel"
          style={{ left: `${left}%` }}
        >
          <span className="h-6 w-[3px] rounded-full bg-muted" />
        </button>
      </div>
      <p className="mt-2 text-[12px] text-muted">
        {t('inst.disks.split.limits', { win: bytes(minWin, lang), lithe: bytes(minLithe, lang) })} {t('inst.disks.split.esp')}
      </p>
    </Panel>
  );
}

// ------------------------------------------------------------------ 03.2 manual

const MOUNTS: PlanPart['mount'][] = ['', '/', '/boot/efi', '/home', '/var', 'swap'];
const FSES: PlanPart['fs'][] = ['ext4', 'btrfs', 'fat32', 'swap'];

function Manual() {
  const { s, set, probe } = useInstall();
  const d = useDisk();
  const lang = getLanguage();
  const [sel, setSel] = useState<number | null>(null);
  const [newSize, setNewSize] = useState('');

  const plan = d ? (s.plan[d.path] ?? planOf(d)) : [];
  useEffect(() => {
    if (d && !s.plan[d.path]) set({ plan: { ...s.plan, [d.path]: planOf(d) } });
  }, [d?.path]);
  if (!d) return null;

  const save = (next: PlanPart[]) => set({ plan: { ...s.plan, [d.path]: next }, mode: 'manual' });
  const row = plan.find((p) => p.id === sel) ?? null;
  const update = (patch: Partial<PlanPart>) => row && save(plan.map((p) => (p.id === row.id ? { ...p, ...patch } : p)));
  const nextId = Math.max(0, ...plan.map((p) => p.id)) + 1;

  /** Free space next to each other becomes one block. */
  const merge = (parts: PlanPart[]) =>
    parts.reduce<PlanPart[]>((acc, p) => {
      const last = acc[acc.length - 1];
      if (last && last.fs === 'free' && p.fs === 'free') last.size += p.size;
      else acc.push({ ...p });
      return acc;
    }, []);

  const create = () => {
    if (!row || row.fs !== 'free') return;
    const size = Math.min(row.size, Math.max(GB / 4, (Number(newSize) || row.size / GB) * GB));
    const made: PlanPart = { id: nextId, device: null, size, fs: 'ext4', mount: '', format: true, flags: [], existing: false, label: null };
    const rest = row.size - size;
    const replaced = [made, ...(rest > GB / 4 ? [{ ...row, id: nextId + 1, size: rest }] : [])];
    save(plan.flatMap((p) => (p.id === row.id ? replaced : [p])));
    setSel(made.id);
    setNewSize('');
  };
  const remove = () => {
    if (!row || row.fs === 'free') return;
    save(merge(plan.map((p) => (p.id === row.id ? { ...p, fs: 'free' as const, mount: '' as const, format: false, flags: [], device: null, label: null } : p))));
    setSel(null);
  };
  const resize = () => {
    if (!row || row.fs === 'free') return;
    const size = (Number(newSize) || 0) * GB;
    if (size < GB / 4) return;
    const i = plan.findIndex((p) => p.id === row.id);
    const after = plan[i + 1];
    const room = row.size + (after?.fs === 'free' ? after.size : 0);
    const target = Math.min(room, size);
    const left = room - target;
    const next = plan.filter((p) => !(after && p.id === after.id && after.fs === 'free')).map((p) => (p.id === row.id ? { ...p, size: target } : p));
    const j = next.findIndex((p) => p.id === row.id);
    if (left > GB / 4) next.splice(j + 1, 0, { id: nextId, device: null, size: left, fs: 'free', mount: '', format: false, flags: [], existing: false, label: null });
    save(merge(next));
    setNewSize('');
  };
  const newTable = async () => {
    const ok = await lithe?.shell.dialog({
      kind: 'confirm',
      title: t('inst.manual.newTable.title'),
      message: t('inst.manual.newTable.message', { disk: d.model }),
      confirmLabel: t('inst.manual.newTable'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (ok) save([{ id: nextId, device: null, size: d.size, fs: 'free', mount: '', format: false, flags: [], existing: false, label: null }]);
  };

  const check = checkPlan(plan, probe?.firmware === 'uefi', edition(s.edition).size);
  const segs: Segment[] = plan.map((p) => ({
    key: String(p.id),
    size: p.size,
    tone:
      p.fs === 'free' ? 'free' : p.mount === '/' ? 'lithe' : p.mount === '/boot/efi' || p.fs === 'fat32' ? 'esp' : p.fs === 'swap' ? 'swap' : p.fs === 'ntfs' ? 'windows' : p.fs === 'other' ? 'reserved' : 'data',
    label: p.fs === 'free' ? t('inst.disks.free') : p.mount || p.label || p.fs,
    sub: p.device ?? t('inst.manual.new'),
  }));

  return (
    <>
      <StageTitle title={t('inst.manual.title')} subtitle={t('inst.manual.subtitle')} />
      <Panel>
        <DiskBar segments={segs} total={d.size} height={36} />
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button onClick={create} disabled={!row || row.fs !== 'free'}>
            <PlusIcon size={13} /> {t('inst.manual.create')}
          </Button>
          <Button onClick={resize} disabled={!row || row.fs === 'free' || !newSize}>
            {t('inst.manual.resize')}
          </Button>
          <Button onClick={remove} disabled={!row || row.fs === 'free'}>
            <TrashIcon size={13} /> {t('inst.manual.delete')}
          </Button>
          <div className="w-[120px]">
            <TextField value={newSize} onChange={(e) => setNewSize(e.target.value.replace(/[^\d.]/g, ''))} placeholder={t('inst.manual.sizeGb')} aria-label={t('inst.manual.sizeGb')} />
          </div>
          <span className="flex-1" />
          <Button onClick={() => void newTable()}>{t('inst.manual.newTable')}</Button>
          <Button onClick={() => save(planOf(d))}>
            <RestoreIcon size={13} /> {t('inst.manual.undo')}
          </Button>
        </div>

        <div className="mt-3 overflow-hidden rounded-[10px] border border-line">
          <div className="grid grid-cols-[1.3fr_0.9fr_1fr_0.8fr_0.6fr_0.8fr] gap-2 border-b border-line bg-control px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
            <span>{t('inst.manual.device')}</span>
            <span>{t('inst.manual.type')}</span>
            <span>{t('inst.manual.mount')}</span>
            <span>{t('inst.manual.size')}</span>
            <span>{t('inst.manual.format')}</span>
            <span>{t('inst.manual.flags')}</span>
          </div>
          {plan.map((p) => (
            <div
              key={p.id}
              onClick={() => setSel(p.id)}
              className={`grid cursor-default grid-cols-[1.3fr_0.9fr_1fr_0.8fr_0.6fr_0.8fr] items-center gap-2 border-b border-line px-3 py-1.5 text-[12px] last:border-b-0 ${
                sel === p.id ? 'bg-selection' : 'hover:bg-hover'
              }`}
            >
              <span className="truncate font-mono">{p.device ?? (p.fs === 'free' ? t('inst.disks.free') : t('inst.manual.new'))}</span>
              {sel === p.id && p.fs !== 'free' ? (
                <select value={p.fs} onChange={(e) => update({ fs: e.target.value as PlanPart['fs'], format: true })} className="rounded-[6px] border border-line-strong bg-field px-1 py-0.5 text-text">
                  {[...new Set([p.fs, ...FSES])].map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              ) : (
                <span>{p.fs === 'free' ? '—' : p.fs}</span>
              )}
              {sel === p.id && p.fs !== 'free' ? (
                <select value={p.mount} onChange={(e) => update({ mount: e.target.value as PlanPart['mount'] })} className="rounded-[6px] border border-line-strong bg-field px-1 py-0.5 text-text">
                  {MOUNTS.map((m) => (
                    <option key={m} value={m}>
                      {m || t('inst.manual.none')}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono">{p.mount || '—'}</span>
              )}
              <span className="tabular-nums">{bytes(p.size, lang)}</span>
              <span>
                {p.fs !== 'free' && (
                  <input
                    type="checkbox"
                    checked={p.format}
                    disabled={!p.existing}
                    onChange={(e) => {
                      setSel(p.id);
                      save(plan.map((x) => (x.id === p.id ? { ...x, format: e.target.checked } : x)));
                    }}
                    aria-label={t('inst.manual.format')}
                    className="accent-[var(--lithe-accent)]"
                  />
                )}
              </span>
              <span className="text-muted">{p.flags.join(', ') || '—'}</span>
            </div>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap gap-4 text-[12px]">
          <Rule ok={check.root} text={t('inst.manual.rule.root')} />
          {probe?.firmware === 'uefi' && <Rule ok={check.esp} text={t('inst.manual.rule.esp')} />}
          <Rule ok={check.fits} text={t('inst.manual.rule.fits', { size: edition(s.edition).size + 10 })} />
        </div>
      </Panel>
      <p className="mt-3 text-center text-[12px] text-muted">{t('inst.disks.nothingWritten')}</p>
    </>
  );
}

function Rule({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className={`flex items-center gap-1.5 ${ok ? 'text-success' : 'text-danger'}`}>
      {ok ? <CheckIcon size={13} /> : <CloseIcon size={11} />} {text}
    </span>
  );
}
