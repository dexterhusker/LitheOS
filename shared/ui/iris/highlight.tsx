import type { ReactNode } from 'react';

/**
 * A small syntax highlighter for IrisAI's code: comments, strings, numbers and keywords, in the
 * terminal's token colours. It builds React elements (never HTML from text).
 */

const KEYWORDS: Record<string, string> = {
  js: 'async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield interface type enum implements',
  python: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self',
  shell: 'if then else elif fi for while until do done case esac function in select return exit local export readonly set unset echo cd sudo',
  c: 'auto bool break case char class const continue default delete do double else enum extern false float for fn func go if impl int let long match mod mut namespace new nullptr package private pub public return short signed sizeof static struct switch template this throw true try type typedef union unsigned use using var virtual void volatile while',
  sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit and or not null as distinct primary key',
};

type Family = keyof typeof KEYWORDS | 'markup' | 'data' | 'diff' | 'plain';

function family(language: string): Family {
  const l = language.toLowerCase();
  if (/^(js|jsx|ts|tsx|javascript|typescript|mjs|cjs)$/.test(l)) return 'js';
  if (/^(py|python)$/.test(l)) return 'python';
  if (/^(sh|bash|zsh|shell|console)$/.test(l)) return 'shell';
  if (/^(c|cpp|c\+\+|h|java|rust|rs|go|kotlin|swift|cs|csharp)$/.test(l)) return 'c';
  if (l === 'sql') return 'sql';
  if (/^(html|xml|svg)$/.test(l)) return 'markup';
  if (/^(json|yaml|yml|toml|ini|conf|css)$/.test(l)) return 'data';
  if (l === 'diff' || l === 'patch') return 'diff';
  return 'plain';
}

const STRING = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
const NUMBER = String.raw`\b\d+(?:\.\d+)?\b`;

function comments(f: Family): string {
  if (f === 'python' || f === 'data') return String.raw`#[^\n]*`;
  if (f === 'shell') return String.raw`(?<![\w$"'{])#[^\n]*`;
  if (f === 'markup') return String.raw`<!--[\s\S]*?(?:-->|$)`;
  if (f === 'sql') return String.raw`--[^\n]*`;
  return String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
}

const colour = (name: 'comment' | 'string' | 'number' | 'keyword', text: string, key: number) => (
  <span key={key} style={{ color: `var(--lithe-code-${name})` }}>
    {text}
  </span>
);

export function highlight(code: string, language: string): ReactNode {
  const f = family(language);
  if (f === 'plain' || code.length > 60_000) return code;
  if (f === 'diff') {
    return code.split('\n').map((line, i) => (
      <span key={i} className={line.startsWith('+') ? 'text-success' : line.startsWith('-') ? 'text-danger' : ''}>
        {`${line}\n`}
      </span>
    ));
  }
  const words = KEYWORDS[f]?.split(' ');
  const pattern = new RegExp(
    `(${comments(f)})|(${STRING}${f === 'js' ? '|`(?:\\\\.|[^`\\\\])*`' : ''})|(${NUMBER})${
      f === 'markup' ? '|(<\\/?[A-Za-z][\\w-]*|\\/?>)' : words ? `|(\\b(?:${words.join('|')})\\b)` : ''
    }`,
    f === 'sql' ? 'gi' : 'g'
  );
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of code.matchAll(pattern)) {
    if (m.index > at) out.push(code.slice(at, m.index));
    out.push(colour(m[1] ? 'comment' : m[2] ? 'string' : m[3] ? 'number' : 'keyword', m[0], m.index));
    at = m.index + m[0].length;
  }
  out.push(code.slice(at));
  return out;
}
