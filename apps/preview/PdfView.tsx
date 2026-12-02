import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { t } from '@shared/i18n';
import type { PdfAnnotation } from '@shared/graph';
import { Spinner } from '@shared/ui/Spinner';

const lithe = window.lithe;

export type PdfTool = 'none' | 'highlight' | 'note';

/** Annotation colours are part of the document (what the reader chose), not of the interface. */
export const HIGHLIGHT_COLOR = '#ffd60a';
const NOTE_COLOR = '#ff9f0a';

type Pdfjs = typeof import('pdfjs-dist');
let pdfjs: Promise<Pdfjs> | null = null;
/** pdf.js is large: loaded the first time a PDF is opened, never for an image or a text file. */
function loadPdfjs(): Promise<Pdfjs> {
  pdfjs ??= (async () => {
    const lib = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    lib.GlobalWorkerOptions.workerSrc = worker;
    return lib;
  })();
  return pdfjs;
}

/** What the reader can search and Iris can read: the text of the first pages. */
async function extractText(doc: PDFDocumentProxy, maxChars = 60_000): Promise<string> {
  let out = '';
  for (let i = 1; i <= doc.numPages && out.length < maxChars; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    out += `${content.items.map((it) => ('str' in it ? it.str : '')).join(' ')}\n`;
  }
  return out.slice(0, maxChars);
}

interface PageProps {
  doc: PDFDocumentProxy;
  number: number;
  width: number;
  placeholderRatio: number;
  tool: PdfTool;
  annotations: PdfAnnotation[];
  selected: number | null;
  onSelect: (index: number | null) => void;
  onAdd: (a: Omit<PdfAnnotation, 'page'>) => void;
  onChange: (index: number, patch: Partial<PdfAnnotation>) => void;
  onVisible: (page: number) => void;
}

/** One page, drawn when it comes into view; annotations sit over it in fractions of its size. */
function PdfPage({ doc, number, width, placeholderRatio, tool, annotations, selected, onSelect, onAdd, onChange, onVisible }: PageProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(placeholderRatio);
  const [visible, setVisible] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number; x2: number; y2: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) onVisible(number);
          setVisible((v) => v || e.isIntersecting);
        }
      },
      { rootMargin: '600px 0px', threshold: [0, 0.5] }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [number, onVisible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void (async () => {
      const page = await doc.getPage(number);
      if (cancelled || !canvas.current) return;
      const base = page.getViewport({ scale: 1 });
      const scale = width / base.width;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: scale * dpr });
      const c = canvas.current;
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      setRatio(base.height / base.width);
      task = page.render({ canvas: c, viewport });
      try {
        await task.promise;
      } catch {
        // a newer render (zoom) replaced this one
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, number, visible, width]);

  const point = (e: ReactPointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  const mine = annotations.map((a, index) => ({ a, index })).filter((x) => x.a.page === number);

  return (
    <div
      ref={box}
      data-page={number}
      className="relative mx-auto mb-3 bg-white shadow-knob"
      style={{ width, height: width * ratio, cursor: tool === 'none' ? 'default' : tool === 'highlight' ? 'crosshair' : 'copy' }}
      onPointerDown={(e) => {
        if (tool === 'none' || e.button !== 0 || (e.target as HTMLElement).closest('[data-annotation]')) {
          if (!(e.target as HTMLElement).closest('[data-annotation]')) onSelect(null);
          return;
        }
        const p = point(e);
        e.currentTarget.setPointerCapture(e.pointerId);
        if (tool === 'note') return onAdd({ kind: 'note', x: p.x, y: p.y, w: 0.04, h: 0.03, text: '', color: NOTE_COLOR });
        setDrag({ x: p.x, y: p.y, x2: p.x, y2: p.y });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, ...(({ x, y }) => ({ x2: x, y2: y }))(point(e)) })}
      onPointerUp={() => {
        if (!drag) return;
        const x = Math.min(drag.x, drag.x2);
        const y = Math.min(drag.y, drag.y2);
        const w = Math.abs(drag.x2 - drag.x);
        const h = Math.abs(drag.y2 - drag.y);
        setDrag(null);
        // a click without a drag is not a highlight
        if (w > 0.005 && h > 0.004) onAdd({ kind: 'highlight', x, y, w, h, text: '', color: HIGHLIGHT_COLOR });
      }}
    >
      <canvas ref={canvas} className="block h-full w-full" aria-label={t('preview.page', { n: number })} />
      {mine.map(({ a, index }) => (
        <div
          key={index}
          data-annotation
          role="button"
          tabIndex={0}
          aria-label={t(a.kind === 'note' ? 'preview.note' : 'preview.highlight')}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(index);
          }}
          className={`absolute ${index === selected ? 'outline outline-2 outline-[var(--lithe-accent)]' : ''}`}
          style={{
            left: `${a.x * 100}%`,
            top: `${a.y * 100}%`,
            width: `${a.w * 100}%`,
            height: `${a.h * 100}%`,
            background: a.kind === 'highlight' ? a.color : a.color,
            opacity: a.kind === 'highlight' ? 0.4 : 0.9,
            mixBlendMode: a.kind === 'highlight' ? 'multiply' : 'normal',
            borderRadius: a.kind === 'note' ? 4 : 2,
          }}
        />
      ))}
      {drag && <div className="pointer-events-none absolute bg-accent opacity-30" style={{ left: `${Math.min(drag.x, drag.x2) * 100}%`, top: `${Math.min(drag.y, drag.y2) * 100}%`, width: `${Math.abs(drag.x2 - drag.x) * 100}%`, height: `${Math.abs(drag.y2 - drag.y) * 100}%` }} />}
      {mine.map(
        ({ a, index }) =>
          index === selected &&
          a.kind === 'note' && (
            <textarea
              key={`n${index}`}
              autoFocus
              defaultValue={a.text}
              rows={3}
              maxLength={1000}
              aria-label={t('preview.note')}
              placeholder={t('preview.notePlaceholder')}
              className="absolute z-10 w-[200px] resize-none rounded-md border border-line-strong bg-surface-solid p-2 text-[12.5px] text-text shadow-knob outline-none"
              style={{ left: `min(${a.x * 100}%, calc(100% - 210px))`, top: `${(a.y + a.h) * 100}%` }}
              onPointerDown={(e) => e.stopPropagation()}
              onBlur={(e) => e.target.value !== a.text && onChange(index, { text: e.target.value })}
            />
          )
      )}
    </div>
  );
}

export function PdfView({
  path,
  data,
  tool,
  zoom,
  annotations,
  selected,
  onSelect,
  onAnnotations,
  onPage,
  onDoc,
}: {
  path: string;
  data: Uint8Array;
  tool: PdfTool;
  zoom: number;
  annotations: PdfAnnotation[];
  selected: number | null;
  onSelect: (i: number | null) => void;
  onAnnotations: (list: PdfAnnotation[]) => void;
  onPage: (page: number, total: number) => void;
  onDoc: (info: { pages: number }) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const current = useRef(1);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(240, Math.min(1400, Math.floor(el.clientWidth - 32)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let dead = false;
    let task: PDFDocumentLoadingTask | null = null;
    setDoc(null);
    setError(null);
    void (async () => {
      try {
        const lib = await loadPdfjs();
        // pdf.js takes ownership of the bytes it is given: hand it a copy
        task = lib.getDocument({ data: data.slice() });
        const loaded = await task.promise;
        if (dead) return;
        const first = await loaded.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        setRatio(vp.height / vp.width);
        setDoc(loaded);
        onDoc({ pages: loaded.numPages });
        onPage(1, loaded.numPages);
        // so what was read can be found again (and summarized) without opening the file
        void extractText(loaded).then((text) => {
          if (!dead && text.trim()) void lithe?.preview.index(path, text);
        });
      } catch (e) {
        if (!dead) setError((e as Error).name === 'PasswordException' ? t('preview.pdf.locked') : t('preview.pdf.failed'));
      }
    })();
    return () => {
      dead = true;
      void task?.destroy();
    };
  }, [data, path, onDoc, onPage]);

  const visiblePage = useCallback(
    (n: number) => {
      if (n !== current.current && doc) {
        current.current = n;
        onPage(n, doc.numPages);
      }
    },
    [doc, onPage]
  );

  if (error) return <p className="m-0 p-8 text-center text-[13px] text-danger">{error}</p>;
  if (!doc) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const pageWidth = Math.round(width * zoom);
  return (
    <div ref={holder} className="h-full overflow-auto bg-bg py-4 [overflow-anchor:none]" data-pdf-scroll>
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage
          key={i}
          doc={doc}
          number={i + 1}
          width={pageWidth}
          placeholderRatio={ratio}
          tool={tool}
          annotations={annotations}
          selected={selected}
          onSelect={onSelect}
          onAdd={(a) => {
            onAnnotations([...annotations, { ...a, page: i + 1 }]);
            if (a.kind === 'note') onSelect(annotations.length);
          }}
          onChange={(index, patch) => onAnnotations(annotations.map((x, j) => (j === index ? { ...x, ...patch } : x)))}
          onVisible={visiblePage}
        />
      ))}
    </div>
  );
}
