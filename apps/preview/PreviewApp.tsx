import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { t } from '@shared/i18n';
import type { PdfAnnotation, PreviewFile } from '@shared/graph';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import { Button, IconButton } from '@shared/ui/Button';
import { bytes as formatBytes } from '@shared/ui/bytes';
import { ChevronLeftIcon, ChevronRightIcon, FileIcon, StarIcon, TrashIcon } from '@shared/ui/icons';
import { Markdown } from '@shared/ui/iris/Markdown';
import { Segmented } from '@shared/ui/Segmented';
import { Spinner } from '@shared/ui/Spinner';
import type { PdfTool } from './PdfView';

// pdf.js is only fetched when a PDF is opened
const PdfView = lazy(() => import('./PdfView').then((m) => ({ default: m.PdfView })));

const lithe = window.lithe;

type Loaded = { file: PreviewFile; data: Uint8Array | null; url: string | null };

/**
 * Preview: an instant look at a file, and a light PDF reader. Opened by name (from Files with
 * the space bar, from Iris) it shows the file and nothing else; space or Esc closes it again,
 * the arrow keys walk through the folder. What it shows is reported, so "summarize this" and
 * "what did I just read?" work. PDF annotations are kept beside the document, not in it.
 */
export function PreviewApp() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState<PdfTool>('none');
  const [zoom, setZoom] = useState(1);
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [page, setPage] = useState<{ n: number; total: number } | null>(null);
  const urlRef = useRef<string | null>(null);
  const savedFor = useRef<string | null>(null);

  const show = useCallback(async (path: string) => {
    if (!lithe) return;
    setBusy(true);
    setError(null);
    const file = await lithe.preview.describe(path);
    if (!file) {
      setBusy(false);
      return setError(t('preview.openFailed'));
    }
    let data: Uint8Array | null = null;
    let url: string | null = null;
    if (file.kind === 'image' || file.kind === 'audio' || file.kind === 'video' || file.kind === 'pdf') {
      data = await lithe.preview.bytes(path);
      if (!data) {
        setBusy(false);
        return setError(t('preview.tooBig'));
      }
      if (file.kind !== 'pdf') url = URL.createObjectURL(new Blob([data.slice().buffer as ArrayBuffer], { type: file.mime }));
    }
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url;
    savedFor.current = null;
    setAnnotations(file.kind === 'pdf' ? await lithe.preview.annotations(path) : []);
    savedFor.current = file.kind === 'pdf' ? path : null;
    setSelected(null);
    setPage(null);
    setZoom(1);
    setTool('none');
    setLoaded({ file, data, url });
    setBusy(false);
    lithe.graph.report({ item: path, selection: null });
  }, []);

  useOpenPaths((paths) => {
    if (paths[0]) void show(paths[0]);
  });
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    []
  );

  // annotations are saved a moment after the last change
  useEffect(() => {
    const path = loaded?.file.path;
    if (!path || savedFor.current !== path) return undefined;
    const timer = setTimeout(() => void lithe?.preview.saveAnnotations(path, annotations), 400);
    return () => clearTimeout(timer);
  }, [annotations, loaded]);

  // what is selected on the page is what "summarize this" means
  useEffect(() => {
    const onSelection = () => {
      const text = window.getSelection()?.toString().trim() ?? '';
      lithe?.graph.report({ selection: text || null });
    };
    document.addEventListener('selectionchange', onSelection);
    return () => document.removeEventListener('selectionchange', onSelection);
  }, []);

  const walk = useCallback(
    (to: string | null) => {
      if (to) void show(to);
    },
    [show]
  );

  // Space and Esc close (a quick look); the arrows walk; +/- zoom a PDF or an image
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea');
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        lithe?.frame.close();
      } else if (e.key === 'ArrowRight' && loaded?.file.kind !== 'audio' && loaded?.file.kind !== 'video') walk(loaded?.file.neighbours.next ?? null);
      else if (e.key === 'ArrowLeft' && loaded?.file.kind !== 'audio' && loaded?.file.kind !== 'video') walk(loaded?.file.neighbours.prev ?? null);
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, z * 1.2));
      else if (e.key === '-') setZoom((z) => Math.max(0.4, z / 1.2));
      else if (e.key === '0') setZoom(1);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) removeSelected();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const removeSelected = () => {
    if (selected === null) return;
    setAnnotations((list) => list.filter((_, i) => i !== selected));
    setSelected(null);
  };

  const file = loaded?.file ?? null;
  const onPage = useCallback((n: number, total: number) => setPage({ n, total }), []);
  const onDoc = useCallback(() => undefined, []);

  return (
    <AppFrame
      title={file ? file.name : t('app.preview')}
      left={
        file && (
          <>
            <IconButton aria-label={t('preview.prev')} data-tip={t('preview.prev')} disabled={!file.neighbours.prev} onClick={() => walk(file.neighbours.prev)}>
              <ChevronLeftIcon size={16} />
            </IconButton>
            <IconButton aria-label={t('preview.next')} data-tip={t('preview.next')} disabled={!file.neighbours.next} onClick={() => walk(file.neighbours.next)}>
              <ChevronRightIcon size={16} />
            </IconButton>
          </>
        )
      }
      right={
        file?.kind === 'pdf' ? (
          <>
            <Segmented<PdfTool>
              label={t('preview.tool')}
              value={tool}
              onChange={setTool}
              options={[
                { value: 'none', label: t('preview.read') },
                { value: 'highlight', label: t('preview.highlight') },
                { value: 'note', label: t('preview.note') },
              ]}
            />
            {selected !== null && (
              <IconButton aria-label={t('preview.deleteAnnotation')} data-tip={t('preview.deleteAnnotation')} onClick={removeSelected}>
                <TrashIcon size={15} />
              </IconButton>
            )}
          </>
        ) : undefined
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <div className="relative min-h-0 flex-1 overflow-auto bg-bg">
          {busy && <div className="absolute inset-0 z-10 flex items-center justify-center bg-bg/60"><Spinner /></div>}
          {!file && !error && !busy && <p className="m-0 p-10 text-center text-[13px] text-muted">{t('preview.empty')}</p>}
          {error && <p className="m-0 p-10 text-center text-[13px] text-danger">{error}</p>}

          {file?.kind === 'image' && loaded?.url && (
            <div className="flex min-h-full min-w-full items-center justify-center p-4">
              <img src={loaded.url} alt={file.name} draggable={false} className="max-h-none max-w-none object-contain" style={zoom === 1 ? { maxWidth: '100%', maxHeight: 'calc(100vh - 120px)' } : { width: `${zoom * 100}%` }} />
            </div>
          )}
          {file?.kind === 'pdf' && loaded?.data && (
            <Suspense fallback={<div className="flex h-full items-center justify-center"><Spinner /></div>}>
              <PdfView path={file.path} data={loaded.data} tool={tool} zoom={zoom} annotations={annotations} selected={selected} onSelect={setSelected} onAnnotations={setAnnotations} onPage={onPage} onDoc={onDoc} />
            </Suspense>
          )}
          {file?.kind === 'markdown' && file.text !== undefined && (
            <div className="mx-auto max-w-[760px] px-6 py-5 text-[14px]"><Markdown text={file.text} /></div>
          )}
          {file?.kind === 'text' && file.text !== undefined && (
            <pre className="m-0 whitespace-pre-wrap break-words px-6 py-5 font-mono text-[13px] leading-relaxed text-text [user-select:text]">{file.text}</pre>
          )}
          {file?.kind === 'audio' && loaded?.url && (
            <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
              <FileIcon size={48} className="text-muted" />
              <audio src={loaded.url} controls autoPlay className="w-full max-w-[480px]" />
            </div>
          )}
          {file?.kind === 'video' && loaded?.url && (
            <div className="flex h-full items-center justify-center p-4"><video src={loaded.url} controls autoPlay className="max-h-full max-w-full" /></div>
          )}
          {file?.kind === 'other' && (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <FileIcon size={48} className="text-muted" />
              <p className="m-0 text-[13px]">{t('preview.noPreview', { name: file.name })}</p>
            </div>
          )}
        </div>
        {file && (
          <footer className="flex shrink-0 items-center gap-3 border-t border-line px-4 py-1.5 text-[12px] text-muted">
            <span>{formatBytes(file.size)}</span>
            {page && <span>{t('preview.pageOf', { n: page.n, total: page.total })}</span>}
            {file.kind === 'pdf' && annotations.length > 0 && (
              <span className="flex items-center gap-1"><StarIcon size={12} />{t('preview.annotations', { count: annotations.length })}</span>
            )}
            <span className="flex-1" />
            {(file.kind === 'pdf' || file.kind === 'image') && (
              <>
                <Button variant="plain" onClick={() => setZoom((z) => Math.max(0.4, z / 1.2))}>−</Button>
                <button type="button" className="min-w-[44px] text-center hover:text-text" onClick={() => setZoom(1)} data-tip={t('preview.zoomReset')}>{Math.round(zoom * 100)}%</button>
                <Button variant="plain" onClick={() => setZoom((z) => Math.min(4, z * 1.2))}>+</Button>
              </>
            )}
          </footer>
        )}
      </div>
    </AppFrame>
  );
}
