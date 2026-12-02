import { useEffect, useState } from 'react';
import { getLanguage, t, type TranslationKey } from '@shared/i18n';
import type { SystemInfo } from '@shared/ipc';
import { Card, Row, SectionTitle } from '@shared/ui/Card';
import { LogoIcon } from '@shared/ui/icons';
import { Spinner } from '@shared/ui/Spinner';
import { Button } from '@shared/ui/Button';
import { CopyIcon } from '@shared/ui/icons';
import { useEdition } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [{ page: 'about', label: 'settings.about', kw: 'settings.kw.about' }];

/** Software LitheOS is made with, and the data it ships. */
const CREDITS: [name: string, licence: string][] = [
  ['Debian GNU/Linux', 'DFSG (various free licences)'],
  ['Linux', 'GPL-2.0'],
  ['X.Org, openbox, picom', 'MIT / GPL-2.0'],
  ['Electron, Chromium', 'MIT / BSD-3-Clause'],
  ['React', 'MIT'],
  ['Tailwind CSS', 'MIT'],
  ['xterm.js', 'MIT'],
  ['node-x11', 'MIT'],
  ['dbus-next', 'MIT'],
  ['GeoNames (cities and time zones)', 'CC BY 4.0 — geonames.org'],
  ['Adwaita / hicolor icon themes', 'LGPL-3.0 / CC BY-SA 3.0'],
  ['Inter, Noto fonts', 'OFL-1.1'],
];

export function AboutPage() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const edition = useEdition();
  useEffect(() => {
    void lithe?.system.info().then(setInfo);
  }, []);
  const lang = getLanguage();
  const gb = (bytes: number) =>
    new Intl.NumberFormat(lang, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 1 }).format(bytes / 1e9);

  return (
    <>
      <Card>
        <div className="flex items-center gap-4 px-5 py-5">
          <LogoIcon size={64} className="text-accent" />
          <div>
            <div className="text-[22px] font-semibold">LitheOS</div>
            <div className="text-[13px] text-muted">{info ? t('about.subtitle', { version: info.version }) : ''}</div>
            {info && <div className="text-[12px] text-muted">{t('settings.about.basedOn', { base: info.base })}</div>}
            {edition?.edition && <div className="text-[12px] text-muted">{t('settings.about.edition', { edition: t(`inst.edition.${edition.edition}` as TranslationKey) })}</div>}
          </div>
          <span className="flex-1" />
          {info && (
            <Button
              onClick={() => {
                const lines = [
                  `LitheOS ${info.version}${edition?.edition ? ` (${edition.edition})` : ''}`,
                  info.base,
                  `${t('settings.about.cpu')}: ${info.cpu} × ${info.cores}`,
                  `${t('settings.about.memory')}: ${gb(info.memory)}`,
                  info.graphics ? `${t('settings.about.graphics')}: ${info.graphics}` : '',
                  `${t('settings.about.kernel')}: ${info.kernel}`,
                ].filter(Boolean);
                void lithe?.clipboard.writeText(lines.join('\n'));
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              <CopyIcon size={14} />
              {copied ? t('settings.keys.copied') : t('settings.about.copy')}
            </Button>
          )}
        </div>
      </Card>
      <SectionTitle>{t('settings.about.device')}</SectionTitle>
      {!info ? (
        <Spinner />
      ) : (
        <Card>
          <Row label={t('settings.about.name')}>
            <span className="text-[13px] text-muted">{info.hostname}</span>
          </Row>
          <Row label={t('settings.about.cpu')}>
            <span className="text-right text-[13px] text-muted">
              {info.cpu} {info.cores > 1 ? `(${t('settings.about.cores', { count: info.cores })})` : ''}
            </span>
          </Row>
          <Row label={t('settings.about.memory')}>
            <span className="text-[13px] text-muted">{gb(info.memory)}</span>
          </Row>
          {info.graphics && (
            <Row label={t('settings.about.graphics')}>
              <span className="text-right text-[13px] text-muted">{info.graphics}</span>
            </Row>
          )}
          <Row label={t('settings.about.acceleration')}>
            <span className="text-right text-[13px] text-muted">
              {t(info.acceleration === 'hardware' ? 'settings.about.acceleration.on' : 'settings.about.acceleration.off')}
            </span>
          </Row>
          {info.disk.total > 0 && (
            <Row label={t('settings.about.storage')}>
              <span className="text-[13px] text-muted">{t('settings.about.storageFree', { free: gb(info.disk.free), total: gb(info.disk.total) })}</span>
            </Row>
          )}
          <Row label={t('settings.about.kernel')}>
            <span className="text-[13px] text-muted">{info.kernel}</span>
          </Row>
        </Card>
      )}
      <SectionTitle>{t('settings.about.credits')}</SectionTitle>
      <Card>
        {CREDITS.map(([name, licence]) => (
          <Row key={name} label={name}>
            <span className="text-[12px] text-muted">{licence}</span>
          </Row>
        ))}
      </Card>
    </>
  );
}
