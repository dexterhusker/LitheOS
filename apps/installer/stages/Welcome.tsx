import { useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { getLanguage, t } from '@shared/i18n';
import type { NetworkState, WifiNetwork } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { ChipIcon, CloseIcon, DriveIcon, EthernetIcon, LockIcon, MonitorIcon, WifiIcon, WifiOffIcon, wifiLevel } from '@shared/ui/icons';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { useInstall } from '../InstallerApp';
import { bytes } from '../state';
import { Panel, PanelTitle, StageTitle } from '../ui';

const lithe = window.lithe;

/** 01 — Welcome: what this computer has (four cards) and the network, which can be set up here. */
export function WelcomeStage() {
  const { probe } = useInstall();
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const [drawer, setDrawer] = useState(false);
  const lang = getLanguage();

  const fixed = probe?.disks.filter((d) => !d.liveMedium) ?? [];
  const gpu = probe?.gpus[0];
  const c = net?.connection;

  return (
    <div className="relative">
      <StageTitle title={t('inst.welcome.title')} subtitle={t('inst.welcome.subtitle')} />
      {!probe ? (
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <Spinner /> {t('inst.welcome.checking')}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Card icon={<ChipIcon size={18} />} title={t('inst.welcome.compute')}>
            <Big>
              {t('inst.welcome.cores', { count: probe.cores })} · {bytes(probe.memory, lang)} RAM · {probe.arch}
            </Big>
            <Small>{probe.cpu}</Small>
          </Card>
          <Card icon={<MonitorIcon size={18} />} title={t('inst.welcome.graphics')}>
            <Big>{gpu ? gpu.name : t('inst.welcome.noGpu')}</Big>
            <Small>
              {gpu?.vram ? t('inst.welcome.vram', { size: bytes(gpu.vram, lang) }) : t('inst.welcome.sharedMemory')}
              {probe.gpus.length > 1 ? ` · ${t('inst.welcome.moreGpus', { count: probe.gpus.length - 1 })}` : ''}
            </Small>
          </Card>
          <Card icon={<DriveIcon size={18} />} title={t('inst.welcome.storage')}>
            <Big>
              {t(fixed.length === 1 ? 'inst.welcome.drives.one' : 'inst.welcome.drives', { count: fixed.length })} ·{' '}
              {probe.firmware === 'uefi' ? 'UEFI' : t('inst.welcome.bios')}
              {probe.firmware === 'uefi' && probe.secureBoot !== null
                ? ` + ${t(probe.secureBoot ? 'inst.welcome.secureBootOn' : 'inst.welcome.secureBootOff')}`
                : ''}
            </Big>
            <Small>{fixed.map((d) => `${d.model} (${bytes(d.size, lang)})`).join(' · ') || t('inst.welcome.noDisks')}</Small>
          </Card>
          <Card
            icon={c?.kind === 'wifi' ? <WifiIcon size={18} level={wifiLevel(c.strength)} /> : c ? <EthernetIcon size={18} /> : <WifiOffIcon size={18} />}
            title={t('inst.welcome.network')}
            extra={
              net?.wifiAvailable ? (
                <Button onClick={() => setDrawer(true)}>{t('inst.welcome.configureWifi')}</Button>
              ) : null
            }
          >
            <Big>
              {c
                ? `${t('inst.welcome.connected')} · ${c.kind === 'wifi' ? c.name : t('controlcentre.ethernet')}`
                : t('inst.welcome.notConnected')}
            </Big>
            <Small>{c ? t('inst.welcome.networkWhy') : t('inst.welcome.offline')}</Small>
          </Card>
        </div>
      )}

      {drawer && net && <WifiDrawer net={net} onClose={() => setDrawer(false)} />}
    </div>
  );
}

function Card({ icon, title, extra, children }: { icon: React.ReactNode; title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Panel className="min-h-[130px]">
      <PanelTitle icon={icon} extra={extra}>
        {title}
      </PanelTitle>
      {children}
    </Panel>
  );
}
const Big = ({ children }: { children: React.ReactNode }) => <p className="text-[15px] font-semibold leading-snug text-text">{children}</p>;
const Small = ({ children }: { children: React.ReactNode }) => <p className="mt-1 text-[12px] leading-snug text-muted">{children}</p>;

/** A slide-over panel: Wi-Fi networks, a password field for the chosen one. */
function WifiDrawer({ net, onClose }: { net: NetworkState; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const connect = async (n: WifiNetwork, pw?: string) => {
    if (!lithe) return;
    setError(null);
    const r = await lithe.network.connect(n.ssid, pw);
    if (r.ok) {
      setOpen(null);
      setPassword('');
    } else if (r.error === 'wrong-password') {
      setOpen(n.ssid);
      if (pw) setError(t('controlcentre.wifi.wrongPassword'));
    } else setError(t('controlcentre.wifi.failed'));
  };

  return (
    <div className="fixed inset-0 z-20 flex justify-end bg-scrim" onClick={onClose}>
      <aside
        className="flex h-full w-[380px] flex-col border-l border-line bg-surface-solid shadow-panel"
        style={{ animation: 'lithe-slide-in 0.2s ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-12 items-center gap-2 border-b border-line px-4">
          <WifiIcon size={16} />
          <span className="flex-1 text-[14px] font-semibold">{t('controlcentre.wifi')}</span>
          <button type="button" onClick={onClose} aria-label={t('frame.close')} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-hover">
            <CloseIcon size={12} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {net.networks.length === 0 && (
            <p className="flex items-center gap-2 p-3 text-[13px] text-muted">
              <Spinner /> {t('controlcentre.wifi.searching')}
            </p>
          )}
          {net.networks.map((n) => (
            <div key={n.ssid} className="rounded-[8px] hover:bg-hover">
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px]"
                onClick={() => (n.active ? undefined : n.secure && !n.known ? setOpen(open === n.ssid ? null : n.ssid) : void connect(n))}
              >
                <WifiIcon size={18} level={wifiLevel(n.strength)} />
                <span className="flex-1 truncate">{n.ssid}</span>
                {n.secure && <LockIcon size={12} className="text-muted" />}
                {net.connecting === n.ssid ? <Spinner /> : n.active ? <span className="text-[12px] text-accent">{t('settings.network.connected')}</span> : null}
              </button>
              {open === n.ssid && (
                <form
                  className="flex gap-2 px-3 pb-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (password) void connect(n, password);
                  }}
                >
                  <div className="flex-1">
                    <TextField reveal autoFocus value={password} invalid={!!error} onChange={(e) => setPassword(e.target.value)} placeholder={t('controlcentre.wifi.password')} aria-label={t('controlcentre.wifi.password')} />
                    {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
                  </div>
                  <Button variant="primary" type="submit" disabled={!password}>
                    {t('controlcentre.wifi.join')}
                  </Button>
                </form>
              )}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
