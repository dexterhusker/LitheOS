import { useSettings } from '@shared/app/mount';
import { t, type TranslationKey } from '@shared/i18n';
import type { IrisState } from '@shared/iris';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { ShieldIcon } from '@shared/ui/icons';
import { ActivityLog } from '@shared/ui/iris/ActivityLog';
import { AppAccessCard, PermissionsCard } from '@shared/ui/iris/Permissions';
import { useVoice, VoiceCard } from '@shared/ui/iris/Voice';
import { ComingLaterPill } from '@shared/ui/Pills';
import { Toggle } from '@shared/ui/Toggle';

/** What Iris may do (capped by the security level), the wake call, and what Iris did. */
export function PermissionsView({ state: s }: { state: IrisState }) {
  const settings = useSettings().iris;
  const voice = useVoice();
  const level = t(`inst.level.${s.policy.level}` as TranslationKey);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[780px] px-5 py-4">
        <Card>
          <Row
            icon={<ShieldIcon size={20} />}
            label={t('settings.iris.level', { name: level })}
            description={t(
              !s.policy.followSecurityLevel
                ? 'settings.iris.level.custom'
                : s.policy.source === 'invalid'
                  ? 'settings.iris.level.invalid'
                  : !s.policy.enabled
                    ? 'settings.iris.level.off'
                    : s.policy.network
                      ? 'settings.iris.level.ok'
                      : 'settings.iris.level.offline'
            )}
            onClick={() => void window.lithe.apps.launch('lithe:settings', ['security-levels'])}
          />
        </Card>

        <SectionTitle>{t('settings.iris.permissions')}</SectionTitle>
        <PermissionsCard s={s} perms={settings.perms}>
          <Row label={t('iris.perm.screen')} description={t('iris.perm.screen.desc')} disabled badge={<ComingLaterPill />}>
            <Toggle label={t('iris.perm.screen')} checked={false} disabled onChange={() => undefined} />
          </Row>
        </PermissionsCard>

        <SectionTitle>{t('iris.apps.title')}</SectionTitle>
        <AppAccessCard s={s} />

        <SectionTitle>{t('iris.voice.title')}</SectionTitle>
        <VoiceCard s={s} voice={settings.voice} full />

        <SectionTitle>{t('settings.iris.audit')}</SectionTitle>
        <Card>
          {/* read again after anything that writes to it */}
          <ActivityLog version={`${s.policy.level}:${s.policy.followSecurityLevel}:${Object.values(s.policy.custom).join()}:${s.selected}:${s.download?.phase}:${s.llm.suspended}:${voice?.status}`} limit={200} filters maxHeight={420} />
        </Card>
        <Note>{t('iris.log.note')}</Note>
      </div>
    </div>
  );
}
