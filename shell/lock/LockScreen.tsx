import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSettings } from '@shared/app/mount';
import { useNow, useTopic } from '@shared/app/hooks';
import { wallpaperLook } from '@shared/app/wallpaper';
import { getLanguage, t } from '@shared/i18n';
import type { AccountInfo, LockState, MediaState } from '@shared/ipc';
import { Avatar } from '@shared/ui/Avatar';
import { ChevronLeftIcon, ChevronRightIcon, EyeIcon, EyeOffIcon, PowerIcon, RestartIcon } from '@shared/ui/icons';
import { Spinner } from '@shared/ui/Spinner';

const lithe = window.lithe;
const NO_LOCK: LockState = { locked: true, waitUntil: 0, liveHint: false };

/**
 * The lock screen: the wallpaper (blurred), the time, the user's picture and name, and the
 * password field. Shut Down and Restart in the bottom-right corner. Every key goes to this
 * page while it shows (system/surfaces/lock.ts).
 */
export function LockScreen() {
  const settings = useSettings();
  const now = useNow();
  const account = useTopic<AccountInfo | null>(lithe?.account, null);
  const wallpaper = useTopic<string | null>(lithe?.wallpaper, null);
  const ownPicture = useTopic<string | null>(lithe?.lockPicture, null);
  const media = useTopic<MediaState | null>(settings.lockscreen.media ? lithe?.media : undefined, null);
  const L = settings.lockscreen;
  const lock = useTopic<LockState>(lithe?.lock, NO_LOCK);
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [checking, setChecking] = useState(false);
  const [wrong, setWrong] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // the field always has the keyboard
  useEffect(() => {
    const focus = () => inputRef.current?.focus();
    focus();
    window.addEventListener('focus', focus);
    document.addEventListener('pointerup', focus);
    return () => {
      window.removeEventListener('focus', focus);
      document.removeEventListener('pointerup', focus);
    };
  }, []);

  // the pause after wrong passwords counts down by the second
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    if (lock.waitUntil <= Date.now()) return;
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [lock.waitUntil, tick]);
  const waiting = Math.max(0, Math.ceil((lock.waitUntil - Math.max(tick, now.getTime())) / 1000));
  // the field is drawn again (to shake) after a wrong password: give the new one the keyboard
  useEffect(() => inputRef.current?.focus(), [wrong, waiting]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!lithe || !password || checking || waiting > 0) return;
    setChecking(true);
    const ok = await lithe.lock.unlock(password);
    setChecking(false);
    if (!ok) {
      setWrong((n) => n + 1);
      setPassword('');
    }
  };

  const locale = getLanguage();
  const time = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: !settings.time.clock24 });
  const date = now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const look =
    L.background === 'picture' && ownPicture
      ? wallpaperLook('picture', ownPicture, { fit: 'fill' })
      : wallpaperLook(settings.wallpaper, wallpaper, { fit: settings.appearance.wallpaperFit, matte: settings.appearance.matte });
  const name = account?.realName || account?.username || '';

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-black text-white">
      <div className={`absolute inset-[-40px] scale-105 blur-[28px] ${look.className}`} style={look.style} />
      <div className="absolute inset-0 bg-black/35" />

      <div className="relative flex h-full flex-col items-center">
        {L.clock === 'large' && (
          <div className="mt-[9vh] flex flex-col items-center">
            <span className="text-[19px] font-medium capitalize opacity-90">{date}</span>
            <span className="text-[96px] font-semibold leading-none tracking-tight tabular-nums">{time}</span>
          </div>
        )}
        {L.clock === 'corner' && (
          <div className="absolute left-7 top-6 flex flex-col">
            <span className="text-[34px] font-semibold leading-none tabular-nums">{time}</span>
            <span className="mt-1 text-[14px] capitalize opacity-85">{date}</span>
          </div>
        )}

        {media && (
          <div className={`${L.clock === 'large' ? 'mt-8' : 'mt-[12vh]'} flex w-[320px] items-center gap-3 rounded-[16px] border border-white/20 bg-white/10 px-4 py-3 backdrop-blur-md`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{media.title || media.app}</span>
              <span className="block truncate text-[12px] opacity-75">{media.artist || media.app}</span>
            </span>
            <MediaButton label={t('lock.media.previous')} disabled={!media.canPrevious} onClick={() => void lithe?.media.command('Previous')}>
              <ChevronLeftIcon size={16} />
            </MediaButton>
            <MediaButton label={media.playing ? t('lock.media.pause') : t('lock.media.play')} onClick={() => void lithe?.media.command('PlayPause')}>
              {media.playing ? <span className="text-[13px] font-bold tracking-[-2px]">❙❙</span> : <span className="text-[13px]">▶</span>}
            </MediaButton>
            <MediaButton label={t('lock.media.next')} disabled={!media.canNext} onClick={() => void lithe?.media.command('Next')}>
              <ChevronRightIcon size={16} />
            </MediaButton>
          </div>
        )}

        <form onSubmit={(e) => void submit(e)} className="mb-[14vh] mt-auto flex flex-col items-center gap-3">
          {L.showUser && (
            <>
              <Avatar account={account} size={88} />
              <span className="text-[18px] font-semibold">{name}</span>
            </>
          )}
          <div
            key={wrong}
            className="flex h-9 w-[260px] items-center gap-1 rounded-full border border-white/25 bg-white/15 pl-4 pr-1 backdrop-blur-md"
            style={wrong ? { animation: 'lithe-shake 0.3s' } : undefined}
          >
            <input
              ref={inputRef}
              type={shown ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={waiting > 0}
              placeholder={t('lock.password')}
              aria-label={t('lock.password')}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-white/60"
            />
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setShown((s) => !s)}
              aria-label={shown ? t('common.hidePassword') : t('common.showPassword')}
              data-tip={shown ? t('common.hidePassword') : t('common.showPassword')}
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:text-white"
            >
              {shown ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
            </button>
            <button
              type="submit"
              disabled={!password || checking || waiting > 0}
              aria-label={t('lock.unlock')}
              data-tip={t('lock.unlock')}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/25 hover:bg-white/35 disabled:opacity-40"
            >
              {checking ? <Spinner /> : <ChevronRightIcon size={16} />}
            </button>
          </div>
          <p className="h-5 text-[13px] text-white/80">
            {waiting > 0
              ? t('lock.wait', { seconds: waiting })
              : wrong > 0
                ? t('lock.wrong')
                : lock.liveHint
                  ? t('lock.liveHint')
                  : ''}
          </p>
        </form>

        <div className="absolute bottom-6 right-7 flex gap-5">
          <PowerButton label={t('topbar.menu.restart.short')} onClick={() => lithe?.power.restart()}>
            <RestartIcon size={20} />
          </PowerButton>
          <PowerButton label={t('topbar.menu.shutdown.short')} onClick={() => lithe?.power.shutdown()}>
            <PowerIcon size={20} />
          </PowerButton>
        </div>
      </div>
    </div>
  );
}

function MediaButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      data-tip={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/20 disabled:opacity-35"
    >
      {children}
    </button>
  );
}

function PowerButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5 text-[12px] text-white/85 hover:text-white">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md hover:bg-white/25">{children}</span>
      {label}
    </button>
  );
}
