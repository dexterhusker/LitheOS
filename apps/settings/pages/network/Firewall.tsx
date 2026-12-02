import { useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { FirewallState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { ShieldIcon, TrashIcon } from '@shared/ui/icons';
import { Segmented } from '@shared/ui/Segmented';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, FeatureGate, useAdminAction } from '../../components';
import type { SearchEntry } from '../../registry';
import { levelName, useSecurity } from '../security/Levels';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'firewall', label: 'settings.page.firewall', kw: 'settings.kw.firewall' },
  { page: 'firewall', anchor: 'fw-services', label: 'settings.fw.services' },
  { page: 'firewall', anchor: 'fw-rules', label: 'settings.fw.rules', kw: 'settings.kw.ports' },
];

const EMPTY: FirewallState = { installed: false, enabled: false, incoming: 'deny', outgoing: 'allow', rules: null };

/** Ready-made openings (system/services/firewall PRESETS). */
const PRESETS: Record<string, string[]> = {
  ssh: ['22/tcp'],
  kdeconnect: ['1714:1764/tcp', '1714:1764/udp'],
  webdev: ['3000/tcp', '5173/tcp', '8000:8080/tcp'],
  streaming: ['47984:48010/tcp', '47998:48010/udp'],
};
const LAN = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];

export function FirewallPage() {
  const fw = useTopic<FirewallState>(lithe?.firewall, EMPTY);
  const action = useAdminAction();
  const security = useSecurity();
  const [port, setPort] = useState('');
  const apply = (list: string[]) => void action.run(() => lithe!.firewall.apply(list));
  const rules = fw.rules ?? [];
  const has = (target: string) => rules.some((r) => r.startsWith(`${target} `) && /ALLOW/.test(r));
  const lan = LAN.every((a) => rules.some((r) => r.includes(a)));
  const incomingChoice = fw.incoming !== 'deny' && fw.incoming !== 'reject' ? 'allow' : lan ? 'lan' : 'deny';

  return (
    <FeatureGate feature="firewall" title={t('settings.page.firewall')} description={t('settings.fw.install')}>
      <Card>
        <Row icon={<ShieldIcon size={20} />} label={t('settings.page.firewall')} description={fw.enabled ? t('settings.fw.on') : t('settings.fw.off')}>
          <Toggle label={t('settings.page.firewall')} checked={fw.enabled} disabled={action.busy} onChange={(on) => apply([on ? 'enable' : 'disable'])} />
        </Row>
        <Row label={t('settings.fw.incoming')} description={t(`settings.fw.incoming.${incomingChoice}.desc` as TranslationKey)}>
          <Segmented
            label={t('settings.fw.incoming')}
            value={incomingChoice}
            onChange={(v) => {
              if (v === 'allow') apply(['default allow incoming']);
              else if (v === 'deny') apply(['default deny incoming', ...(lan ? LAN.map((a) => `delete allow from ${a}`) : [])]);
              else apply(['default deny incoming', ...LAN.filter((a) => !rules.some((r) => r.includes(a))).map((a) => `allow from ${a}`)]);
            }}
            options={(['deny', 'lan', 'allow'] as const).map((x) => ({ value: x, label: t(`settings.fw.incoming.${x}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.fw.outgoing')}>
          <Segmented
            label={t('settings.fw.outgoing')}
            value={fw.outgoing === 'allow' ? 'allow' : 'deny'}
            onChange={(v) => apply([`default ${v} outgoing`])}
            options={[
              { value: 'allow', label: t('settings.fw.allowAll') },
              { value: 'deny', label: t('settings.fw.denyAll') },
            ]}
          />
        </Row>
        <ErrorLine>{action.error}</ErrorLine>
      </Card>

      <SectionTitle anchor="fw-services">{t('settings.fw.services')}</SectionTitle>
      <Card>
        {fw.rules === null ? (
          <Row label={t('settings.fw.rules.locked')} description={t('settings.fw.rules.locked.desc')}>
            <Button onClick={() => void action.run(() => lithe!.firewall.loadRules())}>{t('settings.fw.rules.show')}</Button>
          </Row>
        ) : (
          Object.entries(PRESETS).map(([id, ports]) => {
            const open = ports.every(has);
            return (
              <Row key={id} label={t(`settings.fw.preset.${id}` as TranslationKey)} description={ports.join(', ')}>
                <Toggle
                  label={t(`settings.fw.preset.${id}` as TranslationKey)}
                  checked={open}
                  disabled={action.busy}
                  onChange={(on) => apply(on ? ports.filter((p) => !has(p)).map((p) => `allow ${p}`) : ports.map((p) => `delete allow ${p}`))}
                />
              </Row>
            );
          })
        )}
      </Card>

      {fw.rules !== null && (
        <>
          <SectionTitle anchor="fw-rules">{t('settings.fw.rules')}</SectionTitle>
          <Card>
            {rules.length === 0 && <Row label={t('settings.fw.rules.none')} />}
            {rules.map((r, i) => (
              <Row key={`${i}-${r}`} label={r}>
                <button
                  type="button"
                  aria-label={t('settings.fw.rules.delete')}
                  data-tip={t('settings.fw.rules.delete')}
                  onClick={() => apply([`delete ${i + 1}`])}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
                >
                  <TrashIcon size={14} />
                </button>
              </Row>
            ))}
            <Row label={t('settings.fw.rules.add')} description={t('settings.fw.rules.add.desc')}>
              <TextField value={port} onChange={(e) => setPort(e.target.value)} placeholder="25565/tcp" aria-label={t('settings.fw.rules.add')} className="w-[140px]" invalid={!!port && !/^\d{1,5}(:\d{1,5})?(\/(tcp|udp))?$/.test(port)} />
              <Button
                disabled={!/^\d{1,5}(:\d{1,5})?(\/(tcp|udp))?$/.test(port)}
                onClick={() => {
                  apply([`allow ${port}`]);
                  setPort('');
                }}
              >
                {t('settings.fw.rules.allow')}
              </Button>
            </Row>
          </Card>
        </>
      )}
      <Note>{t('settings.fw.note')}</Note>
      {security.level !== null && <Note>{t('settings.fw.level', { name: levelName(security.level) })}</Note>}
    </FeatureGate>
  );
}
