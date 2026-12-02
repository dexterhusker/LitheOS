import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { DisplayOutput, DisplayState, OutputLayout, PowerState, Settings } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Disclosure, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { StarIcon, SunIcon } from '@shared/ui/icons';
import { Badge, ComingLaterPill } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, FeatureGate, setSettings, useAdminAction, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'display', label: 'settings.display', kw: 'settings.kw.display' },
  { page: 'display', anchor: 'arrangement', label: 'settings.dsp.arrangement', kw: 'settings.kw.arrangement' },
  { page: 'display', anchor: 'resolution', label: 'settings.display.resolution', kw: 'settings.kw.resolution' },
  { page: 'display', anchor: 'refresh-rate', label: 'settings.dsp.rate', kw: 'settings.kw.refreshRate' },
  { page: 'display', anchor: 'orientation', label: 'settings.dsp.orientation', kw: 'settings.kw.orientation' },
  { page: 'display', anchor: 'scale', label: 'settings.display.scale', kw: 'settings.kw.scale' },
  { page: 'display', anchor: 'brightness', label: 'controlcentre.brightness', kw: 'settings.kw.brightness' },
  { page: 'display', anchor: 'night-light', label: 'settings.dsp.night', desc: 'settings.dsp.night.desc', kw: 'settings.kw.nightLight' },
  { page: 'display', anchor: 'vrr', label: 'settings.dsp.vrr', kw: 'settings.kw.vrr' },
  { page: 'display', anchor: 'hdr', label: 'settings.dsp.hdr', kw: 'settings.kw.hdr' },
  { page: 'display', anchor: 'underscan', label: 'settings.dsp.underscan', kw: 'settings.kw.underscan' },
];

const EMPTY: DisplayState = { outputs: [], ddc: [], vrr: { supported: false, driver: null, restartNeeded: false }, ambientLight: false, nightLightActive: false };

/** "16:9" for a resolution, when it is a common shape. */
function aspect(w: number, h: number): string | null {
  const r = w / h;
  const known: [number, string][] = [
    [16 / 9, '16:9'],
    [16 / 10, '16:10'],
    [21 / 9, '21:9'],
    [32 / 9, '32:9'],
    [4 / 3, '4:3'],
    [5 / 4, '5:4'],
    [3 / 2, '3:2'],
  ];
  return known.find(([k]) => Math.abs(k - r) < 0.03)?.[1] ?? null;
}

const rateText = (r: number) => `${Number.isInteger(r) ? r : r.toFixed(2).replace(/0$/, '')} Hz`;

/** The arrangement as it is now. */
function layoutOf(outs: DisplayOutput[], s: Settings): OutputLayout[] {
  const key = outs.filter((o) => o.connected).map((o) => o.edidId ?? o.name).sort().join('|');
  const saved = s.display.layouts[key] ?? [];
  return outs
    .filter((o) => o.connected)
    .map((o) => ({
      name: o.name,
      enabled: o.enabled,
      mode: o.mode ?? o.modes.find((m) => m.preferred)?.size ?? o.modes[0]?.size ?? '1024x768',
      rate: o.rate ?? 0,
      x: o.x,
      y: o.y,
      rotation: o.rotation,
      primary: o.primary,
      underscan: saved.find((l) => l.name === o.name)?.underscan ?? 0,
    }));
}

/** Width and height a screen takes in the arrangement (rotation swaps them). */
function sizeOf(l: OutputLayout): [number, number] {
  const [w, h] = l.mode.split('x').map((n) => parseInt(n, 10)) as [number, number];
  return l.rotation === 90 || l.rotation === 270 ? [h, w] : [w, h];
}

/** No gaps, no overlaps: the dropped screen sticks to the nearest edge of another; all start at 0,0. */
function snap(list: OutputLayout[], moved: string): OutputLayout[] {
  const on = list.filter((l) => l.enabled);
  const me = on.find((l) => l.name === moved);
  const others = on.filter((l) => l.name !== moved);
  if (me && others.length) {
    const [mw, mh] = sizeOf(me);
    let best: { x: number; y: number; d: number } | null = null;
    for (const o of others) {
      const [ow, oh] = sizeOf(o);
      const candidates = [
        { x: o.x - mw, y: me.y }, // left of it
        { x: o.x + ow, y: me.y }, // right
        { x: me.x, y: o.y - mh }, // above
        { x: me.x, y: o.y + oh }, // below
      ].map((c) => ({
        // stay alongside it, aligned to its top/left when close
        x: Math.abs(c.x - o.x) < 80 ? o.x : Math.min(Math.max(c.x, o.x - mw + 40), o.x + ow - 40),
        y: Math.abs(c.y - o.y) < 80 ? o.y : Math.min(Math.max(c.y, o.y - mh + 40), o.y + oh - 40),
      }));
      for (const c of candidates) {
        const overlap = others.some((x) => {
          const [xw, xh] = sizeOf(x);
          return c.x < x.x + xw && x.x < c.x + mw && c.y < x.y + xh && x.y < c.y + mh;
        });
        if (overlap) continue;
        const d = Math.hypot(c.x - me.x, c.y - me.y);
        if (!best || d < best.d) best = { ...c, d };
      }
    }
    if (best) Object.assign(me, { x: Math.round(best.x), y: Math.round(best.y) });
  }
  const minX = Math.min(...on.map((l) => l.x));
  const minY = Math.min(...on.map((l) => l.y));
  return list.map((l) => (l.enabled ? { ...l, x: l.x - minX, y: l.y - minY } : l));
}

/** Screens side by side, left to right, in their current order. */
function extend(list: OutputLayout[]): OutputLayout[] {
  let x = 0;
  return [...list]
    .sort((a, b) => a.x - b.x)
    .map((l) => {
      const out = { ...l, enabled: true, x, y: 0 };
      x += sizeOf(out)[0];
      return out;
    });
}

function Arrangement({
  draft,
  outs,
  selected,
  onSelect,
  onChange,
}: {
  draft: OutputLayout[];
  outs: DisplayOutput[];
  selected: string;
  onSelect: (n: string) => void;
  onChange: (l: OutputLayout[], moved: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const on = draft.filter((l) => l.enabled);
  const maxX = Math.max(...on.map((l) => l.x + sizeOf(l)[0]), 1);
  const maxY = Math.max(...on.map((l) => l.y + sizeOf(l)[1]), 1);
  const W = 560;
  const H = 200;
  const k = Math.min((W - 40) / maxX, (H - 30) / maxY);
  const ox = (W - maxX * k) / 2;
  const oy = (H - maxY * k) / 2;
  const [drag, setDrag] = useState<{ name: string; dx: number; dy: number } | null>(null);

  const start = (e: ReactPointerEvent, l: OutputLayout) => {
    e.preventDefault();
    onSelect(l.name);
    const sx = e.clientX;
    const sy = e.clientY;
    let cur = { dx: 0, dy: 0 };
    // followed on the window (pointer capture alone loses drags in the VM, CLAUDE.md)
    const move = (ev: PointerEvent) => {
      cur = { dx: ev.clientX - sx, dy: ev.clientY - sy };
      setDrag({ name: l.name, ...cur });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      if (Math.hypot(cur.dx, cur.dy) < 3) return;
      onChange(
        draft.map((x) => (x.name === l.name ? { ...x, x: Math.round(x.x + cur.dx / k), y: Math.round(x.y + cur.dy / k) } : x)),
        l.name
      );
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={box} className="lithe-row relative mx-auto my-3 rounded-[10px] bg-bg" style={{ width: W, height: H, touchAction: 'none' }} data-anchor="arrangement">
      {on.map((l) => {
        const [w, h] = sizeOf(l);
        const i = draft.indexOf(l) + 1;
        const o = outs.find((x) => x.name === l.name);
        const dragging = drag?.name === l.name;
        return (
          <button
            key={l.name}
            type="button"
            onPointerDown={(e) => start(e, l)}
            className={`absolute flex flex-col items-center justify-center gap-0.5 rounded-[6px] border-2 text-[12px] ${
              selected === l.name ? 'border-accent bg-selection' : 'border-line-strong bg-surface-solid'
            } ${dragging ? 'z-10 opacity-80' : ''}`}
            style={{ left: ox + l.x * k + (dragging ? drag.dx : 0), top: oy + l.y * k + (dragging ? drag.dy : 0), width: w * k - 4, height: h * k - 4, touchAction: 'none' }}
          >
            <span className="flex items-center gap-1 text-[18px] font-semibold">
              {i}
              {l.primary && <StarIcon size={13} className="text-accent" />}
            </span>
            <span className="max-w-full truncate px-1 text-[11px] text-muted">{o?.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A calibration profile for one screen. */
function IccRow({ outputs }: { outputs: DisplayOutput[] }) {
  const on = outputs.filter((o) => o.enabled);
  const [screen, setScreen] = useState(on[0]?.name ?? '');
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  if (!on.length) return null;
  const file = loaded[screen];
  return (
    <Row label={t('settings.dsp.icc')} description={file ? file.slice(file.lastIndexOf('/') + 1) : t('settings.dsp.icc.desc')} anchor="icc">
      {on.length > 1 && <Select label={t('settings.dsp.icc')} value={screen} onChange={setScreen} options={on.map((o) => ({ value: o.name, label: o.label }))} />}
      {file && (
        <Button onClick={() => void lithe?.monitors.clearIcc(screen).then((ok) => ok && setLoaded(({ [screen]: _gone, ...rest }) => rest))}>{t('settings.dsp.icc.clear')}</Button>
      )}
      <Button onClick={() => void lithe?.monitors.loadIcc(screen).then((f) => f && setLoaded((x) => ({ ...x, [screen]: f })))}>{t('settings.dsp.icc.import')}</Button>
    </Row>
  );
}

function NightLight() {
  const s = useSettings();
  const n = s.display.nightLight;
  const set = (nightLight: Partial<Settings['display']['nightLight']>) => setSettings({ display: { nightLight } });
  const k = (n.temperature - 1700) / (6500 - 1700);
  return (
    <>
      <SectionTitle anchor="night-light">{t('settings.dsp.night')}</SectionTitle>
      <Card>
        <Row label={t('settings.dsp.night')} description={t('settings.dsp.night.desc')}>
          <Toggle label={t('settings.dsp.night')} checked={n.enabled} onChange={(enabled) => set({ enabled })} />
        </Row>
        <SliderRow
          label={t('settings.dsp.night.warmth')}
          value={1 - k}
          onChange={(v) => set({ temperature: Math.round((1700 + (1 - v) * (6500 - 1700)) / 50) * 50 })}
          text={`${n.temperature} K`}
          disabled={!n.enabled}
        />
        <Row label={t('settings.dsp.night.schedule')} disabled={!n.enabled}>
          <Segmented
            label={t('settings.dsp.night.schedule')}
            value={n.schedule}
            onChange={(schedule) => set({ schedule })}
            options={(['sunset', 'custom', 'always'] as const).map((x) => ({ value: x, label: t(`settings.dsp.night.${x}` as TranslationKey) }))}
          />
        </Row>
        {n.schedule === 'custom' && n.enabled && (
          <Row label={t('settings.dsp.night.hours')}>
            <TextField type="time" value={n.from} onChange={(e) => /^\d\d:\d\d$/.test(e.target.value) && set({ from: e.target.value })} aria-label={t('settings.dsp.night.from')} className="w-[110px]" />
            <span className="text-muted">–</span>
            <TextField type="time" value={n.to} onChange={(e) => /^\d\d:\d\d$/.test(e.target.value) && set({ to: e.target.value })} aria-label={t('settings.dsp.night.to')} className="w-[110px]" />
          </Row>
        )}
      </Card>
    </>
  );
}

export function DisplayPage() {
  const s = useSettings();
  const state = useTopic<DisplayState>(lithe?.monitors, EMPTY);
  const power = useTopic<PowerState | null>(lithe?.power, null);
  const outs = state.outputs.filter((o) => o.connected);
  const current = useMemo(() => layoutOf(state.outputs, s), [state.outputs, s]);
  const [draft, setDraft] = useState<OutputLayout[] | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const vrr = useAdminAction();
  const layout = draft ?? current;
  const changed = !!draft && JSON.stringify(draft) !== JSON.stringify(current);
  useEffect(() => {
    if (!selected && current.length) setSelected((current.find((l) => l.primary) ?? current[0]!).name);
  }, [current, selected]);

  const sel = layout.find((l) => l.name === selected) ?? layout[0];
  const selOut = outs.find((o) => o.name === sel?.name);
  const update = (patch: Partial<OutputLayout>) => {
    if (!sel) return;
    let next = layout.map((l) => (l.name === sel.name ? { ...l, ...patch } : patch.primary ? { ...l, primary: false } : l));
    if ('mode' in patch || 'rotation' in patch || 'enabled' in patch) next = extend(next.filter((l) => l.enabled)).concat(next.filter((l) => !l.enabled));
    setDraft(next);
    setResult(null);
  };

  const apply = async () => {
    if (!lithe || !draft) return;
    setBusy(true);
    const r = await lithe.monitors.apply(draft);
    setBusy(false);
    setDraft(null);
    setResult(r === 'kept' ? null : t(r === 'reverted' ? 'settings.dsp.reverted' : 'settings.dsp.failed'));
  };

  const quick = (mode: 'extend' | 'mirror' | string) => {
    let next: OutputLayout[];
    if (mode === 'extend') next = extend(layout.map((l) => ({ ...l, enabled: true })));
    else if (mode === 'mirror') {
      // the largest resolution every screen has
      const common = outs[0]?.modes.filter((m) => outs.every((o) => o.modes.some((x) => x.size === m.size))) ?? [];
      const size = common.sort((a, b) => b.width * b.height - a.width * a.height)[0]?.size;
      if (!size) return;
      next = layout.map((l) => ({ ...l, enabled: true, mode: size, rate: 0, x: 0, y: 0, rotation: 0 }));
    } else next = layout.map((l) => ({ ...l, enabled: l.name === mode, primary: l.name === mode, x: 0, y: 0 }));
    setDraft(next);
  };

  const mode = selOut?.modes.find((m) => m.size === sel?.mode);
  const scalePct = Math.round(s.display.scale * 100);

  return (
    <>
      {outs.length === 0 ? (
        <Card>
          <Row label={t('settings.dsp.none')} description={t('settings.dsp.none.desc')} />
        </Card>
      ) : (
        <Card>
          {outs.length > 1 && (
            <>
              <Arrangement draft={layout} outs={outs} selected={sel?.name ?? ''} onSelect={setSelected} onChange={(l, moved) => setDraft(snap(l, moved))} />
              <Row label={t('settings.dsp.multiple')} description={t('settings.dsp.multiple.desc')}>
                <Select
                  label={t('settings.dsp.multiple')}
                  value={null}
                  placeholder={t('settings.dsp.multiple.choose')}
                  onChange={quick}
                  options={[
                    { value: 'extend', label: t('settings.dsp.extend') },
                    { value: 'mirror', label: t('settings.dsp.mirror') },
                    ...outs.map((o, i) => ({ value: o.name, label: t('settings.dsp.only', { n: i + 1, name: o.label }) })),
                  ]}
                />
                <Button onClick={() => lithe?.monitors.identify()}>{t('settings.dsp.identify')}</Button>
              </Row>
            </>
          )}
          {sel && selOut && (
            <>
              <Row
                label={outs.length > 1 ? t('settings.dsp.screen', { n: layout.indexOf(sel) + 1, name: selOut.label }) : selOut.label}
                description={[selOut.builtin ? t('settings.dsp.builtin') : selOut.name, selOut.mmWidth ? `${Math.round(Math.hypot(selOut.mmWidth, selOut.mmHeight) / 25.4)}″` : ''].filter(Boolean).join(' · ')}
              >
                {outs.length > 1 && (
                  <>
                    <Button disabled={sel.primary || !sel.enabled} onClick={() => update({ primary: true })}>
                      {sel.primary ? t('settings.dsp.isPrimary') : t('settings.dsp.makePrimary')}
                    </Button>
                    <Toggle label={t('settings.dsp.enabled')} checked={sel.enabled} disabled={sel.enabled && layout.filter((l) => l.enabled).length === 1} onChange={(enabled) => update({ enabled })} />
                  </>
                )}
              </Row>
              <Row label={t('settings.display.resolution')} description={t('settings.display.resolution.desc')} anchor="resolution" disabled={!sel.enabled}>
                {mode?.preferred && <Badge tone="accent">{t('settings.dsp.native')}</Badge>}
                <Select
                  label={t('settings.display.resolution')}
                  value={sel.mode}
                  onChange={(m) => update({ mode: m, rate: 0 })}
                  options={selOut.modes.map((m) => ({
                    value: m.size,
                    label: `${m.width} × ${m.height}${aspect(m.width, m.height) ? ` (${aspect(m.width, m.height)})` : ''}${m.preferred ? ` · ${t('settings.dsp.native')}` : ''}`,
                  }))}
                />
              </Row>
              <Row label={t('settings.dsp.rate')} description={t('settings.dsp.rate.desc')} anchor="refresh-rate" disabled={!sel.enabled}>
                <Select
                  label={t('settings.dsp.rate')}
                  value={String(sel.rate || mode?.rates[0] || '')}
                  onChange={(r) => update({ rate: Number(r) })}
                  options={(mode?.rates ?? []).map((r) => ({ value: String(r), label: rateText(r) }))}
                />
              </Row>
              <Row label={t('settings.dsp.orientation')} anchor="orientation" disabled={!sel.enabled}>
                <Segmented
                  label={t('settings.dsp.orientation')}
                  value={String(sel.rotation)}
                  onChange={(v) => update({ rotation: Number(v) as OutputLayout['rotation'] })}
                  options={[0, 90, 180, 270].map((r) => ({ value: String(r), label: t(`settings.dsp.rotate.${r}` as TranslationKey) }))}
                />
              </Row>
              <Disclosure description={t('settings.dsp.advanced.desc')}>
                <SliderRow
                  anchor="underscan"
                  label={t('settings.dsp.underscan')}
                  description={t('settings.dsp.underscan.desc')}
                  value={sel.underscan / 10}
                  onChange={(v) => update({ underscan: Math.round(v * 10) })}
                  text={`${sel.underscan}%`}
                  disabled={!sel.enabled}
                />
              </Disclosure>
              {changed && (
                <Row label={t('settings.dsp.pending')} description={t('settings.dsp.pending.desc')}>
                  <Button onClick={() => setDraft(null)}>{t('common.cancel')}</Button>
                  <Button variant="primary" disabled={busy} onClick={() => void apply()}>
                    {t('settings.dsp.apply')}
                  </Button>
                </Row>
              )}
              <ErrorLine>{result}</ErrorLine>
            </>
          )}
        </Card>
      )}

      <SectionTitle anchor="scale">{t('settings.display.scale')}</SectionTitle>
      <Card>
        <Row label={t('settings.display.scale')} description={t('settings.display.scale.desc')}>
          <Select
            label={t('settings.display.scale')}
            value={String(s.display.scale)}
            options={[1, 1.25, 1.5, 1.75, 2, 2.25, 2.5].map((v) => ({ value: String(v), label: `${Math.round(v * 100)}%` }))}
            onChange={(v) => setSettings({ display: { scale: Number(v) } })}
            placeholder={`${scalePct}%`}
          />
        </Row>
        <SliderRow
          label={t('settings.dsp.scaleFine')}
          value={(s.display.scale - 1) / 1.5}
          onChange={(v) => setSettings({ display: { scale: Math.round((1 + v * 1.5) * 20) / 20 } })}
          text={`${scalePct}%`}
        />
      </Card>

      <SectionTitle anchor="brightness">{t('controlcentre.brightness')}</SectionTitle>
      <Card>
        {power?.brightness !== null && power?.brightness !== undefined && (
          <SliderRow label={t('settings.dsp.builtinBrightness')} icon={<SunIcon size={15} />} value={power.brightness} onChange={(v) => lithe?.power.setBrightness(v)} text={`${Math.round(power.brightness * 100)}%`} />
        )}
        {state.ddc.map((d) => (
          <SliderRow key={d.id} label={d.label} icon={<SunIcon size={15} />} value={d.value / d.max} onChange={(v) => void lithe?.monitors.setDdcBrightness(d.id, v)} text={`${Math.round((d.value / d.max) * 100)}%`} />
        ))}
        {state.ambientLight && (
          <Row label={t('settings.dsp.autoBrightness')} description={t('settings.dsp.autoBrightness.desc')}>
            <Toggle label={t('settings.dsp.autoBrightness')} checked={s.display.autoBrightness} onChange={(autoBrightness) => setSettings({ display: { autoBrightness } })} />
          </Row>
        )}
        {(power?.brightness === null || power?.brightness === undefined) && state.ddc.length === 0 && (
          <Row label={t('settings.dsp.noBrightness')} description={t('settings.dsp.noBrightness.desc')} />
        )}
      </Card>

      <NightLight />

      <SectionTitle>{t('settings.dsp.colour')}</SectionTitle>
      <Card>
        {state.vrr.supported && (
          <Row label={t('settings.dsp.vrr')} description={state.vrr.restartNeeded ? t('settings.dsp.vrr.restart') : t('settings.dsp.vrr.desc')} anchor="vrr">
            <Toggle label={t('settings.dsp.vrr')} checked={s.display.vrr} onChange={(on) => void vrr.run(() => lithe!.monitors.setVrr(on))} disabled={vrr.busy} />
          </Row>
        )}
        <FeatureGate feature="argyll" title={t('settings.dsp.icc')} description={t('settings.dsp.icc.install')}>
          <IccRow outputs={outs} />
        </FeatureGate>
        <Row label={t('settings.dsp.hdr')} description={t('settings.dsp.hdr.desc')} anchor="hdr" disabled badge={<ComingLaterPill />} />
        <Row label={t('settings.dsp.depth')} description={t('settings.dsp.depth.desc')} disabled badge={<ComingLaterPill />} />
        <ErrorLine>{vrr.error}</ErrorLine>
      </Card>
      <Note>{t('settings.dsp.colour.note')}</Note>
    </>
  );
}
