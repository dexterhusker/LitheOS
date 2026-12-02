import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useSettings } from '@shared/app/mount';
import { t } from '@shared/i18n';
import { AppFrame } from '@shared/ui/AppFrame';
import { CloseIcon, PlusIcon } from '@shared/ui/icons';

const lithe = window.lithe;

interface Tab {
  key: number;
  title: string;
}

/** Terminal colours from the theme tokens (tokens.css), so light/dark follow the system. */
function themeFromTokens(): Record<string, string> {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(`--lithe-term-${name}`).trim();
  const accent = css.getPropertyValue('--lithe-selection').trim();
  return {
    background: v('bg'),
    foreground: v('fg'),
    cursor: v('cursor'),
    cursorAccent: v('bg'),
    selectionBackground: accent,
    black: v('black'),
    red: v('red'),
    green: v('green'),
    yellow: v('yellow'),
    blue: v('blue'),
    magenta: v('magenta'),
    cyan: v('cyan'),
    white: v('white'),
    brightBlack: v('bright-black'),
    brightRed: v('red'),
    brightGreen: v('green'),
    brightYellow: v('yellow'),
    brightBlue: v('blue'),
    brightMagenta: v('magenta'),
    brightCyan: v('cyan'),
    brightWhite: v('bright-white'),
  };
}

/** Data that arrives for a session before its tab knows the session id. */
const early = new Map<number, string[]>();
const sinks = new Map<number, (data: string) => void>();
const exits = new Map<number, () => void>();
lithe?.pty.onData((id, data) => {
  const sink = sinks.get(id);
  if (sink) sink(data);
  else early.set(id, [...(early.get(id) ?? []), data]);
});
lithe?.pty.onExit((id) => exits.get(id)?.());

let nextKey = 1;

/**
 * Terminal: a real shell in a pseudo-terminal (see system/services/pty), shown with xterm.js.
 * Tabs, copy/paste, colours from the theme.
 */
export function TerminalApp() {
  const [tabs, setTabs] = useState<Tab[]>(() => [{ key: nextKey++, title: t('app.terminal') }]);
  const [active, setActive] = useState(tabs[0]!.key);

  const newTab = () => {
    const key = nextKey++;
    setTabs((ts) => [...ts, { key, title: t('app.terminal') }]);
    setActive(key);
  };
  const closeTab = (key: number) => {
    setTabs((ts) => {
      const left = ts.filter((x) => x.key !== key);
      if (!left.length) lithe?.frame.close();
      else if (key === active) setActive(left[Math.max(0, ts.findIndex((x) => x.key === key) - 1)]!.key);
      return left;
    });
  };
  const setTitle = (key: number, title: string) => setTabs((ts) => ts.map((x) => (x.key === key ? { ...x, title } : x)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      const i = tabs.findIndex((x) => x.key === active);
      if (e.shiftKey && e.key.toLowerCase() === 't') newTab();
      else if (e.shiftKey && e.key.toLowerCase() === 'w') closeTab(active);
      else if (e.key === 'PageDown') setActive(tabs[(i + 1) % tabs.length]!.key);
      else if (e.key === 'PageUp') setActive(tabs[(i - 1 + tabs.length) % tabs.length]!.key);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const current = tabs.find((x) => x.key === active);

  return (
    <AppFrame
      title={current?.title ?? t('app.terminal')}
      left={
        <div className="flex min-w-0 items-center gap-1" role="tablist">
          {tabs.length > 1 &&
            tabs.map((tab) => (
              <div
                key={tab.key}
                role="tab"
                aria-selected={tab.key === active}
                onClick={() => setActive(tab.key)}
                className={`group flex h-7 min-w-0 max-w-[160px] cursor-default items-center gap-1 rounded-[6px] pl-2.5 pr-1 text-[12px] ${
                  tab.key === active ? 'bg-selection font-medium' : 'text-muted hover:bg-hover'
                }`}
              >
                <span className="truncate">{tab.title}</span>
                <button
                  type="button"
                  aria-label={t('terminal.closeTab')}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.key);
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full opacity-60 hover:bg-pressed hover:opacity-100"
                >
                  <CloseIcon size={11} />
                </button>
              </div>
            ))}
          <button
            type="button"
            onClick={newTab}
            aria-label={t('terminal.newTab')}
            data-tip={`${t('terminal.newTab')} (Ctrl+Shift+T)`}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted hover:bg-hover hover:text-text"
          >
            <PlusIcon size={15} />
          </button>
        </div>
      }
    >
      {tabs.map((tab) => (
        <TerminalView
          key={tab.key}
          visible={tab.key === active}
          onTitle={(title) => setTitle(tab.key, title)}
          onExit={() => closeTab(tab.key)}
        />
      ))}
    </AppFrame>
  );
}

function TerminalView({ visible, onTitle, onExit }: { visible: boolean; onTitle: (t: string) => void; onExit: () => void }) {
  const settings = useSettings();
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const idRef = useRef(-1);
  const cb = useRef({ onTitle, onExit });
  cb.current = { onTitle, onExit };

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !lithe) return;
    const term = new Terminal({
      fontFamily: "'Noto Sans Mono', 'DejaVu Sans Mono', 'Liberation Mono', monospace",
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      allowProposedApi: false,
      scrollback: 5000,
      theme: themeFromTokens(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    // Ctrl+Shift+C / Ctrl+Shift+V copy and paste (plain Ctrl+C stays "interrupt").
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey || !e.shiftKey) return true;
      if (e.key.toLowerCase() === 'c') {
        if (term.hasSelection()) lithe.clipboard.writeText(term.getSelection());
        return false;
      }
      if (e.key.toLowerCase() === 'v') {
        void lithe.clipboard.readText().then((text) => term.paste(text));
        return false;
      }
      return true;
    });

    let disposed = false;
    void lithe.pty.create(term.cols, term.rows).then((id) => {
      if (disposed) {
        if (id >= 0) lithe.pty.kill(id);
        return;
      }
      if (id < 0) {
        term.write(`\x1b[2m${t('terminal.unavailable')}\x1b[0m\r\n`);
        return;
      }
      idRef.current = id;
      sinks.set(id, (data) => term.write(data));
      exits.set(id, () => cb.current.onExit());
      for (const data of early.get(id) ?? []) term.write(data);
      early.delete(id);
      term.onData((data) => lithe.pty.write(id, data));
      term.onResize(({ cols, rows }) => lithe.pty.resize(id, cols, rows));
    });
    term.onTitleChange((title) => cb.current.onTitle(title || t('app.terminal')));

    const ro = new ResizeObserver(() => {
      if (host.offsetWidth > 0) fit.fit();
    });
    ro.observe(host);
    return () => {
      disposed = true;
      ro.disconnect();
      const id = idRef.current;
      if (id >= 0) {
        sinks.delete(id);
        exits.delete(id);
        lithe.pty.kill(id);
      }
      term.dispose();
    };
  }, []);

  // theme and accent changes apply at once
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.theme = themeFromTokens();
  }, [settings.theme, settings.accent]);

  useEffect(() => {
    if (!visible) return;
    requestAnimationFrame(() => {
      fitRef.current?.fit();
      termRef.current?.focus();
    });
  }, [visible]);

  const menu = async (e: ReactMouseEvent) => {
    e.preventDefault();
    const term = termRef.current;
    if (!lithe || !term) return;
    const choice = await lithe.shell.menu({
      items: [
        { id: 'copy', label: t('files.copy'), disabled: !term.hasSelection() },
        { id: 'paste', label: t('files.paste') },
        null,
        { id: 'all', label: t('terminal.selectAll') },
        { id: 'clear', label: t('terminal.clear') },
      ],
      anchor: { x: e.clientX, y: e.clientY, width: 0, height: 0 },
      placement: 'pointer',
    });
    if (choice === 'copy') lithe.clipboard.writeText(term.getSelection());
    else if (choice === 'paste') term.paste(await lithe.clipboard.readText());
    else if (choice === 'all') term.selectAll();
    else if (choice === 'clear') term.clear();
    term.focus();
  };

  return (
    <div
      className={`absolute inset-0 p-2 ${visible ? '' : 'invisible'}`}
      style={{ background: 'var(--lithe-term-bg)' }}
      onContextMenu={menu}
    >
      <div ref={hostRef} className="h-full w-full" />
    </div>
  );
}
