import { Fragment, type ReactNode } from 'react';
import { t } from '../../i18n';
import { Button } from '../Button';
import { CopyIcon } from '../icons';
import { highlight } from './highlight';

/**
 * A model's answer: paragraphs, lists, headings, bold and code. Only React elements are built,
 * so nothing a model writes is ever treated as HTML, and links aren't clickable.
 */

export interface Artifact {
  id: string;
  /** A fence's language, or '' for plain output. */
  language: string;
  content: string;
  title: string;
}

export type Segment = { kind: 'text'; text: string } | { kind: 'code'; language: string; code: string };

export function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const m of text.matchAll(/^```([\w+.#-]*)[^\n]*\n([\s\S]*?)(?:^```[ \t]*$|(?![\s\S]))/gm)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    out.push({ kind: 'code', language: m[1]!, code: m[2]!.replace(/\n$/, '') });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

function inline(line: string): ReactNode {
  return line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, i) => {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="rounded-[4px] bg-control px-1 font-mono text-[0.92em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function Prose({ text }: { text: string }) {
  return (
    <>
      {text
        .trim()
        .split(/\n{2,}/)
        .filter(Boolean)
        .map((block, i) => (
          <p key={i} className="my-1.5 whitespace-pre-wrap break-words leading-relaxed first:mt-0 last:mb-0">
            {block.split('\n').map((line, j) => {
              const heading = /^#{1,6} +(.*)$/.exec(line);
              const item = /^\s*[-*] +(.*)$/.exec(line);
              return (
                <Fragment key={j}>
                  {j > 0 && '\n'}
                  {heading ? <strong>{inline(heading[1]!)}</strong> : item ? <>•&#8196;{inline(item[1]!)}</> : inline(line)}
                </Fragment>
              );
            })}
          </p>
        ))}
    </>
  );
}

export const copyText = (text: string) => window.lithe?.clipboard.writeText(text);

export function CodeBlock({ language, code, onOpen, maxHeight = 220 }: { language: string; code: string; onOpen?: () => void; maxHeight?: number }) {
  return (
    <div className="my-2 overflow-hidden rounded-md border border-line bg-bg">
      <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-1">
        <span className="min-w-0 flex-1 truncate text-[11px] uppercase tracking-wide text-muted">{language || t('iris.code.output')}</span>
        {onOpen && (
          <Button variant="plain" className="!h-6 !px-2 !text-[12px]" onClick={onOpen}>
            {t('iris.code.open')}
          </Button>
        )}
        <Button variant="plain" className="!h-6 !px-2 !text-[12px]" onClick={() => copyText(code)}>
          <CopyIcon size={13} />
          {t('iris.code.copy')}
        </Button>
      </div>
      <pre className="m-0 overflow-auto px-3 py-2 font-mono text-[12px] leading-relaxed text-text [user-select:text]" style={{ maxHeight }}>
        {highlight(code, language)}
      </pre>
    </div>
  );
}

/** `onOpen`: gives code blocks a button that shows them in the drawer (the block's index). */
export function Markdown({ text, onOpen }: { text: string; onOpen?: (block: number) => void }) {
  let block = 0;
  return (
    <div className="[user-select:text]">
      {segments(text).map((s, i) => {
        if (s.kind === 'text') return <Prose key={i} text={s.text} />;
        const n = block++;
        return <CodeBlock key={i} language={s.language} code={s.code} onOpen={onOpen ? () => onOpen(n) : undefined} />;
      })}
    </div>
  );
}
