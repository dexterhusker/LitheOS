import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AppInfo } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { GamepadIcon } from '@shared/ui/icons';
import { Badge } from '@shared/ui/Pills';
import { FeatureGate, useFeatures } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [{ page: 'controllers', label: 'settings.page.controllers', kw: 'settings.kw.gamepad' }];

interface Pad {
  index: number;
  id: string;
  axes: number[];
  buttons: number[];
  rumble: boolean;
}

/**
 * Game controllers through the browser's Gamepad API (the kernel's joystick devices): every
 * stick and button live, and a rumble test. Read once per frame while this page is open
 * (the API has no change events for sticks).
 */
function usePads(): Pad[] {
  const [pads, setPads] = useState<Pad[]>([]);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const list = (navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g);
      setPads(
        list.map((g) => ({
          index: g.index,
          id: g.id,
          axes: [...g.axes],
          buttons: g.buttons.map((b) => b.value),
          rumble: !!(g as Gamepad & { vibrationActuator?: unknown }).vibrationActuator,
        }))
      );
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, []);
  return pads;
}

function rumble(index: number): void {
  const g = navigator.getGamepads?.()[index] as (Gamepad & { vibrationActuator?: { playEffect: (t: string, p: object) => Promise<unknown> } }) | null;
  void g?.vibrationActuator?.playEffect('dual-rumble', { duration: 600, strongMagnitude: 0.9, weakMagnitude: 0.6 });
}

function Stick({ x, y }: { x: number; y: number }) {
  return (
    <span className="relative block h-14 w-14 rounded-full border border-line-strong bg-control">
      <span className="absolute h-3 w-3 rounded-full bg-accent" style={{ left: `calc(${50 + x * 40}% - 6px)`, top: `calc(${50 + y * 40}% - 6px)` }} />
    </span>
  );
}

export function ControllersPage() {
  const pads = usePads();
  const features = useFeatures();
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const tools = apps.filter((a) => /input-remapper|oversteer/i.test(a.id));

  return (
    <>
      <Card>
        {pads.length === 0 && <Row icon={<GamepadIcon size={20} />} label={t('settings.gp.none')} description={t('settings.gp.none.desc')} />}
        {pads.map((p) => (
          <div key={p.index} className="lithe-row flex flex-col gap-3 px-4 py-3">
            <div className="flex items-center gap-3">
              <GamepadIcon size={20} className="text-muted" />
              <span className="min-w-0 flex-1 truncate text-[13px]">{p.id}</span>
              {p.rumble && <Button onClick={() => rumble(p.index)}>{t('settings.gp.rumble')}</Button>}
            </div>
            <div className="flex items-center gap-4">
              {p.axes.length >= 2 && <Stick x={p.axes[0]!} y={p.axes[1]!} />}
              {p.axes.length >= 4 && <Stick x={p.axes[2]!} y={p.axes[3]!} />}
              <div className="flex flex-wrap gap-1.5">
                {p.buttons.map((v, i) => (
                  <span key={i} className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] tabular-nums ${v > 0.5 ? 'bg-accent text-on-accent' : 'bg-control text-muted'}`}>
                    {i}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ))}
      </Card>
      <Note>{t('settings.gp.note')}</Note>

      <SectionTitle>{t('settings.gp.support')}</SectionTitle>
      <Card>
        <Row label={t('settings.gp.udev')} description={t('settings.gp.udev.desc')}>
          {features?.steamDevices ? <Badge tone="success">{t('settings.installed')}</Badge> : <Badge>{t('settings.notInstalled')}</Badge>}
        </Row>
      </Card>
      {!features?.steamDevices && (
        <>
          <div className="h-3" />
          <FeatureGate feature="steamDevices" title={t('settings.gp.udev')} description={t('settings.gp.udev.install')}>
            <span />
          </FeatureGate>
        </>
      )}
      {tools.length > 0 && (
        <>
          <SectionTitle>{t('settings.gp.tools')}</SectionTitle>
          <Card>
            {tools.map((a) => (
              <Row key={a.id} label={a.name} description={a.comment}>
                <Button onClick={() => void lithe?.apps.launch(a.id)}>{t('settings.open')}</Button>
              </Row>
            ))}
          </Card>
        </>
      )}
    </>
  );
}
