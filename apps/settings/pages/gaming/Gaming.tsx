import { useEffect } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { GamingState, Settings } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { GamepadIcon } from '@shared/ui/icons';
import { Badge } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Spinner } from '@shared/ui/Spinner';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, FeatureGate, PageLink, setSettings, useAdminAction, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'gaming', label: 'settings.gaming', kw: 'settings.kw.gaming' },
  { page: 'gaming', anchor: 'game-mode', label: 'settings.gm.auto', desc: 'settings.gm.auto.desc', kw: 'settings.kw.gameMode' },
  { page: 'gaming', anchor: 'game-boost', label: 'settings.gm.boost' },
  { page: 'gaming-compat', label: 'settings.page.gamingCompat', kw: 'settings.kw.compat' },
  { page: 'gaming-compat', anchor: 'mangohud', label: 'settings.gm.mangohud', kw: 'settings.kw.mangohud' },
];

const EMPTY: GamingState = { active: null, checks: null };

export function GamingPage({ navigate }: { navigate: Navigate }) {
  const s = useSettings();
  const g = s.gaming;
  const state = useTopic<GamingState>(lithe?.gaming, EMPTY);
  const set = (gaming: Partial<Settings['gaming']>) => setSettings({ gaming });
  const toggle = (key: keyof Settings['gaming'], label: TranslationKey, desc?: TranslationKey, anchor?: string) => (
    <Row label={t(label)} description={desc ? t(desc) : undefined} anchor={anchor} disabled={!g.auto && key !== 'auto'}>
      <Toggle label={t(label)} checked={g[key] as boolean} onChange={(v) => set({ [key]: v })} />
    </Row>
  );
  return (
    <>
      <Card>
        <Row
          icon={<GamepadIcon size={22} />}
          label={state.active ? t('settings.gm.playing', { name: state.active.name }) : t('settings.gm.idle')}
          description={state.active?.gamemode ? t('settings.gm.gamemodeOn') : t('settings.gm.idle.desc')}
        />
      </Card>
      <SectionTitle anchor="game-mode">{t('settings.gm.mode')}</SectionTitle>
      <Card>
        {toggle('auto', 'settings.gm.auto', 'settings.gm.auto.desc')}
        {toggle('boost', 'settings.gm.boost', 'settings.gm.boost.desc', 'game-boost')}
        {toggle('boostPrimaryOnly', 'settings.gm.primaryOnly', 'settings.gm.primaryOnly.desc')}
        {toggle('unredirect', 'settings.gm.unredirect', 'settings.gm.unredirect.desc')}
        {toggle('dnd', 'settings.gm.dnd')}
        <Row label={t('settings.gm.iris')} description={t('settings.gm.iris.desc')}>
          <Toggle label={t('settings.gm.iris')} checked={s.iris.gamingHandoff} onChange={(gamingHandoff) => setSettings({ iris: { gamingHandoff } })} />
        </Row>
      </Card>
      <SectionTitle>{t('settings.gm.performance')}</SectionTitle>
      <FeatureGate feature="gamemode" title={t('settings.gm.gamemode')} description={t('settings.gm.gamemode.install')}>
        <Card>
          <Row label={t('settings.gm.gamemode')} description={t('settings.gm.gamemode.desc')}>
            <Badge tone="success">{t('settings.installed')}</Badge>
          </Row>
        </Card>
      </FeatureGate>
      <div className="h-4" />
      <Card>
        <PageLink icon={<GamepadIcon size={20} />} label={t('settings.page.gamingCompat')} description={t('settings.hub.gamingCompat')} onClick={() => navigate('gaming-compat')} />
      </Card>
    </>
  );
}

export function GamingCompatPage() {
  const s = useSettings();
  const g = s.gaming;
  const state = useTopic<GamingState>(lithe?.gaming, EMPTY);
  const action = useAdminAction();
  useEffect(() => void lithe?.gaming.runChecks(), []);
  const c = state.checks;
  const ok = (v: boolean) => <Badge tone={v ? 'success' : 'warning'}>{t(v ? 'settings.gm.ready' : 'settings.gm.missing')}</Badge>;

  return (
    <>
      <SectionTitle>{t('settings.gm.checks')}</SectionTitle>
      <Card>
        {!c ? (
          <Row label={t('settings.gm.checking')}>
            <Spinner />
          </Row>
        ) : (
          <>
            <Row label={t('settings.gm.multiarch')} description={t('settings.gm.multiarch.desc')}>
              {ok(c.multiarch)}
              {!c.multiarch && <Button onClick={() => void action.run(() => lithe!.gaming.enableMultiarch())}>{t('settings.gm.enable')}</Button>}
            </Row>
            <Row label={t('settings.gm.vulkan')} description={c.vulkan.length ? c.vulkan.join(' · ') : t('settings.gm.vulkan.none')}>
              {ok(c.vulkan.length > 0)}
            </Row>
            <Row label={t('settings.gm.gamemode')}>{ok(c.gamemode)}</Row>
            <Row label={t('settings.gm.steamDevices')} description={t('settings.gp.udev.desc')}>
              {ok(c.steamDevices)}
            </Row>
            <Row label="Steam">{ok(c.steam)}</Row>
          </>
        )}
        <ErrorLine>{action.error}</ErrorLine>
      </Card>

      <SectionTitle anchor="mangohud">{t('settings.gm.mangohud')}</SectionTitle>
      <FeatureGate feature="mangohud" title={t('settings.gm.mangohud')} description={t('settings.gm.mangohud.install')}>
        <Card>
          <Row label={t('settings.gm.mangohud')} description={t('settings.gm.mangohud.desc')}>
            <Segmented
              label={t('settings.gm.mangohud')}
              value={g.mangohud}
              onChange={(mangohud) => setSettings({ gaming: { mangohud } })}
              options={(['off', 'fps', 'compact', 'full'] as const).map((m) => ({ value: m, label: t(`settings.gm.hud.${m}` as TranslationKey) }))}
            />
          </Row>
          <Row label={t('settings.gm.hudPosition')} disabled={g.mangohud === 'off'}>
            <Select
              label={t('settings.gm.hudPosition')}
              value={g.mangohudPosition}
              onChange={(mangohudPosition) => setSettings({ gaming: { mangohudPosition } })}
              options={(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((p) => ({ value: p, label: t(`settings.gm.pos.${p}` as TranslationKey) }))}
            />
          </Row>
        </Card>
      </FeatureGate>
      <Note>{t('settings.gm.mangohud.note')}</Note>
    </>
  );
}
