import type { IrisCard, IrisMessage } from '../../../shared/iris';

/**
 * How earlier tool use goes back to a model. A completed tool is sent the way the model made
 * it: an assistant message with `tool_calls`, then a `role: "tool"` message with the result.
 * It used to be written into the assistant's text as "[Turn off Dark Mode: done, …]", and small
 * models copied that pattern on the next turn, "doing" things by printing it. Pure functions,
 * driven by scripts/test-iris.sh.
 */

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; content: string; tool_call_id: string };

const FINISHED: IrisCard['state'][] = ['done', 'failed', 'denied', 'cancelled'];
const OUTPUT_IN_HISTORY = 2000;

/** What a bracketed pretend result looks like: "[Run this command: done, …]" at the start of a line. */
const FAKE_LINE = /^[ \t]*\[[^\]\n]{1,160}:\s*(?:done|failed|denied|cancelled|blocked|running|waiting)\b[^\]\n]*\][ \t]*$/gim;

export const looksLikeFakeTool = (text: string): boolean => {
  FAKE_LINE.lastIndex = 0;
  return FAKE_LINE.test(text);
};

/** The text without any such lines. */
export const stripFakeTool = (text: string): string => text.replace(FAKE_LINE, '').replace(/\n{3,}/g, '\n\n').trim();

/** The text of a tool's result as the model reads it. */
const resultText = (card: IrisCard): string =>
  `${card.state}: ${card.reply ?? ''}${card.output ? `\n${card.output.slice(0, OUTPUT_IN_HISTORY)}` : ''}`.trim();

/** An assistant message of an earlier turn: its tool calls with their results, then what it said. */
export function assistantHistory(m: IrisMessage): ChatMessage[] {
  const done = (m.cards ?? []).filter((c) => c.fn && FINISHED.includes(c.state));
  const out: ChatMessage[] = [];
  if (done.length) {
    out.push({
      role: 'assistant',
      content: '',
      tool_calls: done.map((c) => ({ id: c.id, type: 'function', function: { name: c.fn!.name, arguments: c.fn!.args } })),
    });
    for (const c of done) out.push({ role: 'tool', tool_call_id: c.id, content: resultText(c) });
  }
  // (conversations saved before this carry the pretend lines in their text)
  const said = stripFakeTool(m.text);
  if (said || !done.length) out.push({ role: 'assistant', content: said || '…' });
  return out;
}

/** Characters a message takes of the context budget (the calls' arguments count too). */
export const sizeOf = (m: ChatMessage): number =>
  m.content.length + (m.role === 'assistant' ? (m.tool_calls ?? []).reduce((n, c) => n + c.function.name.length + c.function.arguments.length, 0) : 0);

/** Said to a model that wrote a tool result instead of calling the tool. */
export const FAKE_TOOL_CORRECTION =
  'Your last message only imitated a tool result in square brackets: nothing was done. Do not write results yourself. If the request needs a tool, call it now with a real function call; otherwise answer in plain words.';
