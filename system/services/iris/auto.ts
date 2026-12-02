import { wantsTools } from '../../../shared/irisWork';
import { compatOf, fitsGpu, IRIS_TIER_IDS, irisTierInfo, type IrisHardware, type IrisTierId } from '../../../shared/iris';

/**
 * Iris Auto: which downloaded tier answers a message. Pure functions (no desktop, no models),
 * so scripts/test-iris.sh drives the real code.
 *
 * Iris Pulse is not a choice here: it already answers whole-sentence commands before any model
 * is asked (services/iris/pulse), so what reaches this is what Pulse did not understand.
 */

export { wantsTools };

export type Complexity = 'light' | 'standard' | 'heavy';

export interface PromptFacts {
  /** Files, folders or terminal output attached. */
  attachments: number;
  /** Their text, in characters. */
  attachedChars: number;
}

// words in English, Spanish and Catalan; whole-word matches on text without accents
const HEAVY = [
  'code', 'coding', 'program', 'script', 'function', 'class', 'refactor', 'debug', 'bug', 'stack ?trace', 'traceback', 'algorithm',
  'architecture', 'regex', 'sql', 'compile', 'implement', 'unit tests?', 'optimi[sz]e', 'analy[sz]e', 'review the', 'codebase',
  'whole project', 'multiple files', 'across (?:the )?files', 'reason about', 'prove', 'design a',
  'codigo', 'programa', 'funcion', 'depura', 'refactoriza', 'algoritmo', 'arquitectura', 'prueba unitaria', 'optimiza', 'analiza', 'proyecto entero', 'varios archivos',
  'codi', 'funcio', 'algorisme', 'prova unitaria', 'optimitza', 'analitza', 'projecte sencer', 'diversos fitxers',
];
const STANDARD = [
  'and then', 'then', 'after that', 'afterwards', 'first', 'summari[sz]e', 'summary', 'edit', 'modify', 'rewrite', 'translate', 'compare', 'explain', 'check', 'diagnose', 'find out', 'install',
  'y luego', 'luego', 'despues', 'primero', 'resume', 'resumen', 'edita', 'modifica', 'reescribe', 'traduce', 'compara', 'explica', 'comprueba', 'revisa', 'diagnostica', 'instala',
  'i despres', 'llavors', 'primer', 'resumeix', 'resum', 'tradueix', 'explica', 'comprova', 'diagnostica', 'instal.la',
];
const ACTIONS = /\b(create|make|write|open|turn|set|change|delete|move|rename|read|show|list|find|save|copy|switch|crea|escribe|abre|cambia|borra|mueve|renombra|lee|muestra|guarda|copia|obre|canvia|esborra|mou|llegeix|mostra|desa)\b/g;

const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const anyWord = (list: string[], text: string) => new RegExp(`\\b(?:${list.join('|')})\\b`).test(text);

/** How demanding a message is: a quick question or one step; a few steps; or real reasoning and code. */
export function classify(message: string, facts: PromptFacts = { attachments: 0, attachedChars: 0 }): Complexity {
  const text = plain(message);
  if (
    message.includes('```') ||
    facts.attachments >= 2 ||
    facts.attachedChars > 6000 ||
    message.length > 700 ||
    anyWord(HEAVY, text)
  ) {
    return 'heavy';
  }
  const steps = (text.match(ACTIONS) ?? []).length;
  const numbered = (message.match(/^\s*\d+[.)]\s/gm) ?? []).length >= 2;
  if (facts.attachments > 0 || numbered || steps >= 2 || message.length > 220 || anyWord(STANDARD, text)) return 'standard';
  return 'light';
}

/** Spark < Core < Prism < Nova. */
const rank = (t: IrisTierId): number => IRIS_TIER_IDS.indexOf(t);

/**
 * The best downloaded tier for the work. Never one that is not on disk, and never one this
 * computer can't run: with a card in use a tier must fit its memory (8 GB: up to Iris Core; Iris Spark needs none),
 * so a switch from one tier to another never needs more than the card has. Nothing usable
 * downloaded: the lightest one there is. Null: nothing downloaded.
 */
export function pickTier(complexity: Complexity, installed: readonly IrisTierId[], hw: IrisHardware, onGpu: boolean, needTools = false): IrisTierId | null {
  const have = IRIS_TIER_IDS.filter((t) => installed.includes(t));
  if (!have.length) return null;
  const usable = have.filter((t) => compatOf(t, hw) !== 'exceeds' && (!onGpu || irisTierInfo(t).minVram === null || fitsGpu(irisTierInfo(t), hw)));
  if (!usable.length) return have[0]!;
  // work on files and apps goes to a tier that calls tools dependably, if one can run here
  const reliable = needTools ? usable.filter((t) => irisTierInfo(t).reliableTools) : [];
  const pool = reliable.length ? reliable : usable;
  if (complexity === 'light') return pool[0]!;
  if (complexity === 'heavy') return pool[pool.length - 1]!;
  // standard: the one nearest Iris Core; between two equally near, the stronger
  return [...pool].sort((a, b) => Math.abs(rank(a) - 1) - Math.abs(rank(b) - 1) || rank(b) - rank(a))[0]!;
}
