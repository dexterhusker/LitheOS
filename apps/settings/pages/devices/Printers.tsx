import { useEffect } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { PrintersState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { PlusIcon, PrinterIcon, StarIcon } from '@shared/ui/icons';
import { Badge, ComingLaterPill } from '@shared/ui/Pills';
import { Spinner } from '@shared/ui/Spinner';
import { bytes, ErrorLine, FeatureGate, useAdminAction } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'printers', label: 'settings.page.printers', kw: 'settings.kw.printers' },
  { page: 'printers', anchor: 'add-printer', label: 'settings.pr.add' },
  { page: 'printers', anchor: 'scanners', label: 'settings.pr.scanners', kw: 'settings.kw.scanner' },
];

const EMPTY: PrintersState = { printers: [], jobs: [], scanners: [], found: null, scanning: false };

export function PrintersPage() {
  const p = useTopic<PrintersState>(lithe?.printers, EMPTY);
  const action = useAdminAction();
  useEffect(() => void lithe?.printers.refresh(), []);

  return (
    <>
      <FeatureGate feature="printing" title={t('settings.pr.printing')} description={t('settings.pr.printing.install')}>
        <Card>
          {p.printers.length === 0 && <Row icon={<PrinterIcon size={20} />} label={t('settings.pr.none')} description={t('settings.pr.none.desc')} />}
          {p.printers.map((pr) => (
            <Row
              key={pr.name}
              icon={<PrinterIcon size={20} />}
              label={pr.description}
              description={t(`settings.pr.state.${pr.state}` as TranslationKey)}
              badge={pr.isDefault ? <Badge tone="accent">{t('settings.pr.default')}</Badge> : undefined}
            >
              {!pr.isDefault && (
                <button type="button" aria-label={t('settings.pr.makeDefault')} data-tip={t('settings.pr.makeDefault')} onClick={() => void lithe?.printers.setDefault(pr.name)} className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-hover">
                  <StarIcon size={14} />
                </button>
              )}
              <Button onClick={() => void lithe?.printers.testPage(pr.name)}>{t('settings.pr.test')}</Button>
              <Button variant="plain" onClick={() => void action.run(() => lithe!.printers.remove(pr.name))}>
                {t('settings.pr.remove')}
              </Button>
            </Row>
          ))}
          <Row label={t('settings.pr.ink')} description={t('settings.pr.ink.desc')} disabled badge={<ComingLaterPill />} />
        </Card>

        {p.jobs.length > 0 && (
          <>
            <SectionTitle>{t('settings.pr.queue')}</SectionTitle>
            <Card>
              {p.jobs.map((j) => (
                <Row key={j.id} label={`${j.printer} · ${j.title}`} description={bytes(j.size)}>
                  <Button variant="plain" onClick={() => void lithe?.printers.cancelJob(j.id)}>
                    {t('common.cancel')}
                  </Button>
                </Row>
              ))}
            </Card>
          </>
        )}

        <SectionTitle anchor="add-printer">{t('settings.pr.add')}</SectionTitle>
        <Card>
          <Row label={t('settings.pr.find')} description={t('settings.pr.find.desc')}>
            {p.scanning && <Spinner />}
            <Button variant="primary" disabled={p.scanning} onClick={() => void action.run(() => lithe!.printers.discover())}>
              {t('settings.pr.findButton')}
            </Button>
          </Row>
          {p.found?.length === 0 && <Row label={t('settings.pr.found.none')} />}
          {p.found?.map((f) => (
            <Row key={f.uri} icon={<PrinterIcon size={20} />} label={f.name} description={f.uri}>
              <Button onClick={() => void action.run(() => lithe!.printers.add(f.uri, f.name))}>
                <PlusIcon size={14} />
                {t('settings.pr.addButton')}
              </Button>
            </Row>
          ))}
          <ErrorLine>{action.error}</ErrorLine>
        </Card>
        <Note>{t('settings.pr.note')}</Note>
      </FeatureGate>

      <SectionTitle anchor="scanners">{t('settings.pr.scanners')}</SectionTitle>
      <FeatureGate feature="scanning" title={t('settings.pr.scanners')} description={t('settings.pr.scanning.install')}>
        <Card>
          {p.scanners.length === 0 && <Row label={t('settings.pr.scanners.none')} />}
          {p.scanners.map((sc) => (
            <Row key={sc.id} label={sc.name} description={sc.id} />
          ))}
          <Row label={t('settings.pr.scanApp')}>
            <Button onClick={() => void lithe?.printers.openScanner()}>{t('settings.pr.scanApp.open')}</Button>
          </Row>
        </Card>
      </FeatureGate>
    </>
  );
}
