import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import { SCREEN_OFF_CHOICES, SUSPEND_CHOICES, type PowerDetails, type PowerState, type Settings } from '@shared/ipc';
import { settingsDefaults } from '@shared/settingsSchema';
import { Card, KeyValues, Note, Row, SectionTitle } from '@shared/ui/Card';
import { BatteryIcon } from '@shared/ui/icons';
import { Badge, Meter } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, FeatureGate, minutes, ResetRow, setSettings, useAdminAction, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'power', label: 'settings.power', kw: 'settings.kw.power' },
  { page: 'power', anchor: 'power-mode', label: 'settings.pwr.mode', kw: 'settings.kw.powerMode' },
  { page: 'power', anchor: 'battery', label: 'settings.pwr.battery', kw: 'settings.kw.battery' },
  { page: 'power', anchor: 'charge-limit', label: 'settings.pwr.limit', desc: 'settings.pwr.limit.desc' },
  { page: 'power', anchor: 'screen-off', label: 'settings.power.screenOff', kw: 'settings.kw.screenOff' },
  { page: 'power', anchor: 'sleep', label: 'settings.pwr.sleep', kw: 'settings.kw.sleep' },
  { page: 'power', anchor: 'lid', label: 'settings.pwr.lid', kw: 'settings.kw.lid' },
  { page: 'power', anchor: 'power-button', label: 'settings.pwr.button' },
];

const NO_DETAILS: PowerDetails = { onAC: true, profiles: [], profile: null, battery: null, canHibernate: false, lid: false };

export function PowerPage() {
  const s = useSettings();
  const p = s.power;
  const power = useTopic<PowerState | null>(lithe?.power, null);
  const d = useTopic<PowerDetails>(lithe?.power.details, NO_DETAILS);
  const limit = useAdminAction();
  const set = (power: Partial<Settings['power']>) => setSettings({ power });
  const bat = power?.battery;
  const hasBattery = !!bat;
  const timeSelect = (key: 'screenOffMinutes' | 'screenOffBatteryMinutes' | 'suspendMinutes' | 'suspendBatteryMinutes', choices: readonly number[], label: string) => (
    <Select label={label} value={String(p[key])} onChange={(v) => set({ [key]: Number(v) })} options={choices.map((m) => ({ value: String(m), label: minutes(m) }))} />
  );

  return (
    <>
      <SectionTitle anchor="power-mode">{t('settings.pwr.mode')}</SectionTitle>
      <FeatureGate feature="powerProfiles" title={t('settings.pwr.mode')} description={t('settings.pwr.mode.install')}>
        <Card>
          <Row label={t('settings.pwr.mode')} description={t(`settings.pwr.mode.${d.profile ?? 'balanced'}.desc` as TranslationKey)}>
            <Segmented
              label={t('settings.pwr.mode')}
              value={d.profile ?? 'balanced'}
              onChange={(name) => void lithe?.power.setProfile(name)}
              options={['power-saver', 'balanced', 'performance']
                .filter((x) => d.profiles.includes(x))
                .map((x) => ({ value: x, label: t(`settings.pwr.mode.${x}` as TranslationKey) }))}
            />
          </Row>
          {hasBattery && (
            <Row label={t('settings.pwr.autoSaver')} description={t('settings.pwr.autoSaver.desc')}>
              <Toggle label={t('settings.pwr.autoSaver')} checked={p.autoSaver} onChange={(autoSaver) => set({ autoSaver })} />
            </Row>
          )}
        </Card>
      </FeatureGate>

      {hasBattery && bat && (
        <>
          <SectionTitle anchor="battery">{t('settings.pwr.battery')}</SectionTitle>
          <Card>
            <Row icon={<BatteryIcon size={22} percent={bat.percent} charging={bat.charging} />} label={`${bat.percent}%`} description={t(bat.charging ? 'settings.power.charging' : 'settings.power.onBattery')}>
              {d.battery?.watts !== null && d.battery?.watts !== undefined && <Badge>{`${d.battery.watts} W`}</Badge>}
            </Row>
            {d.battery && (
              <>
                {d.battery.health !== null && (
                  <div className="lithe-row flex flex-col gap-1.5 px-4 py-3">
                    <div className="flex items-baseline gap-3">
                      <span className="flex-1 text-[13px]">{t('settings.pwr.health')}</span>
                      <span className="text-[12px] tabular-nums text-muted">{Math.round(d.battery.health * 100)}%</span>
                    </div>
                    <Meter label={t('settings.pwr.health')} total={1} parts={[{ value: d.battery.health, color: d.battery.health < 0.6 ? 'var(--lithe-warning)' : 'var(--lithe-success)' }]} />
                    <span className="text-[12px] text-muted">{t('settings.pwr.health.desc')}</span>
                  </div>
                )}
                {d.battery.cycles !== null && <KeyValues rows={[[t('settings.pwr.cycles'), String(d.battery.cycles)]]} />}
                {d.battery.chargeLimitSupported && (
                  <Row label={t('settings.pwr.limit')} description={t('settings.pwr.limit.desc')} anchor="charge-limit">
                    <Segmented
                      label={t('settings.pwr.limit')}
                      value={String(d.battery.chargeLimit === 80 ? 80 : 100)}
                      onChange={(v) => void limit.run(() => lithe!.power.setChargeLimit(Number(v)))}
                      options={[
                        { value: '80', label: t('settings.pwr.limit.80') },
                        { value: '100', label: t('settings.pwr.limit.100') },
                      ]}
                    />
                  </Row>
                )}
                <ErrorLine>{limit.error}</ErrorLine>
              </>
            )}
          </Card>
        </>
      )}

      <SectionTitle anchor="screen-off">{t('settings.pwr.idle')}</SectionTitle>
      <Card>
        <Row label={t('settings.power.screenOff')} description={hasBattery ? t('settings.pwr.pluggedIn') : t('settings.power.screenOff.desc')}>
          {timeSelect('screenOffMinutes', SCREEN_OFF_CHOICES, t('settings.power.screenOff'))}
        </Row>
        {hasBattery && <Row label={t('settings.power.screenOff')} description={t('settings.pwr.onBattery')}>{timeSelect('screenOffBatteryMinutes', SCREEN_OFF_CHOICES, t('settings.power.screenOff'))}</Row>}
        {power?.canSuspend && (
          <>
            <Row label={t('settings.pwr.sleep')} description={hasBattery ? t('settings.pwr.pluggedIn') : t('settings.pwr.sleep.desc')} anchor="sleep">
              {timeSelect('suspendMinutes', SUSPEND_CHOICES, t('settings.pwr.sleep'))}
            </Row>
            {hasBattery && <Row label={t('settings.pwr.sleep')} description={t('settings.pwr.onBattery')}>{timeSelect('suspendBatteryMinutes', SUSPEND_CHOICES, t('settings.pwr.sleep'))}</Row>}
          </>
        )}
        {power?.brightness !== null && power?.brightness !== undefined && (
          <Row label={t('settings.pwr.dim')} description={t('settings.pwr.dim.desc')}>
            <Toggle label={t('settings.pwr.dim')} checked={p.dim} onChange={(dim) => set({ dim })} />
          </Row>
        )}
      </Card>
      <Note>{t('settings.pwr.idle.note')}</Note>

      <SectionTitle>{t('settings.pwr.buttons')}</SectionTitle>
      <Card>
        {d.lid && (
          <Row label={t('settings.pwr.lid')} anchor="lid">
            <Select
              label={t('settings.pwr.lid')}
              value={p.lid}
              onChange={(lid) => set({ lid })}
              options={(['suspend', 'lock', 'blank', 'hibernate', 'ignore'] as const)
                .filter((x) => x !== 'hibernate' || d.canHibernate)
                .map((x) => ({ value: x, label: t(`settings.pwr.lid.${x}` as TranslationKey) }))}
            />
          </Row>
        )}
        <Row label={t('settings.pwr.button')} anchor="power-button">
          <Select
            label={t('settings.pwr.button')}
            value={p.powerButton}
            onChange={(powerButton) => set({ powerButton })}
            options={(['ask', 'suspend', 'hibernate', 'shutdown', 'blank'] as const)
              .filter((x) => x !== 'hibernate' || d.canHibernate)
              .map((x) => ({ value: x, label: t(`settings.pwr.button.${x}` as TranslationKey) }))}
          />
        </Row>
      </Card>

      <SectionTitle>{t('settings.reset')}</SectionTitle>
      <Card>
        <ResetRow onReset={() => setSettings({ power: settingsDefaults().power })} />
      </Card>
    </>
  );
}
