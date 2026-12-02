import { useEffect, useMemo, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { getLanguage, t, tn, type TranslationKey } from '@shared/i18n';
import { DEFAULT_APP_KINDS, type AppInfo, type DefaultApps, type PackageInfo } from '@shared/ipc';
import { fold } from '@shared/search';
import { AppIcon } from '@shared/ui/AppIcon';
import { Button } from '@shared/ui/Button';
import { Card, Disclosure, Row, SectionTitle } from '@shared/ui/Card';
import { AppsIcon, SearchIcon, CheckIcon, PackageIcon, RocketIcon } from '@shared/ui/icons';
import { Badge } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'apps', label: 'settings.apps', kw: 'settings.kw.apps' },
  { page: 'installed', label: 'settings.apps.installed', kw: 'settings.kw.uninstall' },
  { page: 'defaults', label: 'settings.apps.defaults', kw: 'settings.kw.defaults' },
  { page: 'defaults', anchor: 'file-types', label: 'settings.app.types', kw: 'settings.kw.fileTypes' },
];

/** File types people most often want to choose the app for. */
const FILE_TYPES: [string, string][] = [
  ['.pdf', 'application/pdf'],
  ['.txt', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.json', 'application/json'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.mp3', 'audio/mpeg'],
  ['.mp4', 'video/mp4'],
  ['.mkv', 'video/x-matroska'],
  ['.zip', 'application/zip'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
];

function FileTypeRow({ ext, mime, name }: { ext: string; mime: string; name: (id: string) => string }) {
  const [d, setD] = useState<{ current: string | null; candidates: string[] } | null>(null);
  useEffect(() => void lithe?.packages.mimeDefault(mime).then(setD), [mime]);
  return (
    <Row label={ext} description={mime}>
      {d?.candidates.length ? (
        <Select
          label={ext}
          value={d.current}
          placeholder={t('settings.apps.noDefault')}
          options={d.candidates.map((id) => ({ value: id, label: name(id) }))}
          onChange={(id) => void lithe?.packages.setMimeDefault(mime, id).then((ok) => ok && setD({ ...d, current: id }))}
        />
      ) : (
        <span className="text-[12px] text-muted">{t('settings.apps.noneInstalled')}</span>
      )}
    </Row>
  );
}

export function AppsPage({ navigate }: { navigate: Navigate }) {
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  return (
    <Card>
      <Row
        icon={<AppsIcon size={20} />}
        label={t('settings.apps.installed')}
        description={tn('settings.apps.count', apps.length)}
        onClick={() => navigate('installed')}
      />
      <Row icon={<CheckIcon size={20} />} label={t('settings.apps.defaults')} description={t('settings.apps.defaults.desc')} onClick={() => navigate('defaults')} />
      <Row icon={<RocketIcon size={20} />} label={t('settings.page.startup')} description={t('settings.hub.startup')} onClick={() => navigate('startup')} />
      <Row icon={<PackageIcon size={20} />} label={t('settings.page.sources')} description={t('settings.hub.sources')} onClick={() => navigate('sources')} />
    </Card>
  );
}

const formatSize = (bytes: number) =>
  bytes <= 0
    ? ''
    : new Intl.NumberFormat(getLanguage(), {
        style: 'unit',
        unit: bytes < 1e9 ? 'megabyte' : 'gigabyte',
        maximumFractionDigits: 1,
      }).format(bytes / (bytes < 1e9 ? 1e6 : 1e9));

export function InstalledAppsPage() {
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const [query, setQuery] = useState('');
  const [info, setInfo] = useState<Record<string, PackageInfo>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; text: string } | null>(null);
  const [filter, setFilter] = useState<'all' | 'user' | 'flatpak' | 'builtin'>('all');

  useEffect(() => {
    if (!lithe || !apps.length) return;
    let live = true;
    void lithe.packages.describe(apps.map((a) => a.id)).then((list) => {
      if (live) setInfo(Object.fromEntries(list.map((p) => [p.appId, p])));
    });
    return () => {
      live = false;
    };
  }, [apps]);

  const shown = useMemo(() => {
    const q = fold(query);
    return apps.filter((a) => {
      const src = info[a.id]?.source;
      if (filter === 'builtin' && src !== 'builtin') return false;
      if (filter === 'flatpak' && src !== 'flatpak') return false;
      if (filter === 'user' && !info[a.id]?.removable) return false;
      return !q || fold(a.name).includes(q);
    });
  }, [apps, query, filter, info]);

  const appMenu = async (app: AppInfo, e: { clientX: number; clientY: number }) => {
    if (!lithe) return;
    const choice = await lithe.shell.menu({
      items: [
        { id: 'cache', label: t('settings.app.clearCache') },
        { id: 'all', label: t('settings.app.reset'), danger: true },
      ],
      anchor: { x: e.clientX, y: e.clientY, width: 0, height: 0 },
      placement: 'pointer',
    });
    if (choice === 'all') {
      const ok = await lithe.shell.dialog({ kind: 'confirm', title: t('settings.app.reset.title', { name: app.name }), message: t('settings.app.reset.message'), confirmLabel: t('settings.app.reset'), danger: true });
      if (ok) void lithe.packages.clearData(app.id, 'all');
    } else if (choice === 'cache') void lithe.packages.clearData(app.id, 'cache');
  };

  const uninstall = async (app: AppInfo) => {
    if (!lithe) return;
    setMessage(null);
    setBusy(app.id);
    const preview = await lithe.packages.preview(app.id);
    if (!preview) {
      setBusy(null);
      return;
    }
    if (preview.blocked.length) {
      setBusy(null);
      await lithe.shell.dialog({
        kind: 'info',
        title: t('settings.apps.cannotRemove', { name: app.name }),
        message: t('settings.apps.cannotRemove.desc', { packages: preview.blocked.join(', ') }),
      });
      return;
    }
    const others = preview.removes.filter((p) => p !== preview.pkg);
    const ok = await lithe.shell.dialog({
      kind: 'confirm',
      title: t('settings.apps.confirmRemove', { name: app.name }),
      message: others.length ? t('settings.apps.alsoRemoves', { packages: others.join(', ') }) : t('settings.apps.confirmRemove.desc'),
      icon: app.icon,
      confirmLabel: t('settings.apps.uninstall'),
      danger: true,
    });
    if (!ok) {
      setBusy(null);
      return;
    }
    const res = await lithe.packages.uninstall(app.id);
    setBusy(null);
    if (!res.ok && res.error !== 'cancelled') {
      setMessage({ id: app.id, text: res.error === 'denied' ? t('settings.admin.denied') : t('settings.apps.removeFailed') });
    }
  };

  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <Segmented
          label={t('settings.app.filter')}
          value={filter}
          onChange={setFilter}
          options={(['all', 'user', 'flatpak', 'builtin'] as const).map((f) => ({ value: f, label: t(`settings.app.filter.${f}` as TranslationKey) }))}
        />
      </div>
      <div className="mb-3 max-w-[320px]">
        <TextField
          leading={<SearchIcon size={15} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('launcher.search')}
          aria-label={t('launcher.search')}
        />
      </div>
      <Card>
        {shown.map((a) => {
          const p = info[a.id];
          return (
            <Row
              key={a.id}
              icon={<AppIcon src={a.icon} name={a.name} size={30} />}
              label={a.name}
              badge={p ? <Badge tone={p.source === 'flatpak' ? 'accent' : 'neutral'}>{t(`settings.app.source.${p.source}` as TranslationKey)}</Badge> : undefined}
              description={
                message?.id === a.id ? (
                  <span className="text-danger">{message.text}</span>
                ) : p?.pkg ? (
                  [p.pkg, formatSize(p.size)].filter(Boolean).join(' · ')
                ) : a.id.startsWith('lithe:') ? (
                  t('settings.apps.builtIn')
                ) : undefined
              }
            >
              {busy === a.id ? (
                <Spinner />
              ) : (
                <>
                  {p?.source === 'flatpak' && (
                    <Button variant="plain" onClick={(e) => void appMenu(a, e)}>
                      {t('settings.app.data')}
                    </Button>
                  )}
                  {p?.removable && <Button onClick={() => void uninstall(a)}>{t('settings.apps.uninstall')}</Button>}
                </>
              )}
            </Row>
          );
        })}
      </Card>
    </>
  );
}

export function DefaultAppsPage() {
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const defaults = useTopic<DefaultApps | null>(lithe?.packages.defaults, null);
  const name = (id: string) => apps.find((a) => a.id === id)?.name ?? id;
  if (!defaults) return null;
  return (
    <>
    <Card>
      {DEFAULT_APP_KINDS.map((kind) => {
        const d = defaults[kind];
        return (
          <Row key={kind} label={t(`settings.apps.kind.${kind}` as TranslationKey)}>
            {d.candidates.length ? (
              <Select
                label={t(`settings.apps.kind.${kind}` as TranslationKey)}
                value={d.current}
                placeholder={t('settings.apps.noDefault')}
                options={d.candidates.map((id) => ({ value: id, label: name(id) }))}
                onChange={(id) => void lithe?.packages.setDefault(kind, id)}
              />
            ) : (
              <span className="text-[12px] text-muted">{t('settings.apps.noneInstalled')}</span>
            )}
          </Row>
        );
      })}
    </Card>
    <SectionTitle anchor="file-types">{t('settings.app.types')}</SectionTitle>
    <Card>
      <Disclosure label={t('settings.app.types')} description={t('settings.app.types.desc')}>
        {FILE_TYPES.map(([ext, mime]) => (
          <FileTypeRow key={ext} ext={ext} mime={mime} name={name} />
        ))}
      </Disclosure>
    </Card>
    </>
  );
}
