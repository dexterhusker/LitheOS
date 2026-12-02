import type { IrisToolCall } from '../../../../shared/iris';
import { matchRules, normalise } from './grammar';
import { distance, type PulseRegistry, type RegistryItem } from './registry';

/**
 * Iris Pulse: a command to a tool call, with no model: compiled rules first (grammar.ts),
 * then the registry of apps and Settings panels (registry.ts). Null = escalate.
 */

const OPEN = /^(?:open up|open|launch|start|run|go to|show me|show|abre|abrir|inicia|lanza|ejecuta|ve a|muestra|obre|obrir|executa|engega|ves a|mostra) +(.+)$/;
/** "opn", "lanch", "abrre": one slip in the verb. */
const SLIPPABLE = ['open', 'launch', 'abre', 'obre'];
const ART = /^(?:(?:the|my|el|la|los|las|els|les) |l')/;

// "bluetooth settings", "ajustes de bluetooth", "configuració de la pantalla"
const SETTINGS_AFTER = /^(.+?) (?:settings|preferences|options)$/;
const SETTINGS_BEFORE = /^(?:(?:settings|preferences) (?:for|of)|(?:ajustes|configuracion|opciones|preferencias) (?:de|del)|(?:configuracio|parametres|opcions|preferencies) (?:de|del)) (.+)$/;

function withoutVerb(text: string): { rest: string; verb: boolean } {
  const m = OPEN.exec(text);
  if (m) return { rest: m[1]!, verb: true };
  const space = text.indexOf(' ');
  const first = text.slice(0, space);
  if (space > 0 && first.length >= 3 && SLIPPABLE.some((v) => distance(first, v) === 1)) return { rest: text.slice(space + 1), verb: true };
  return { rest: text, verb: false };
}

function callFor(item: RegistryItem): IrisToolCall {
  return item.kind === 'app'
    ? { tool: 'app.launch', appId: item.id, name: item.name }
    : { tool: 'settings.open', page: item.id, ...(item.anchor ? { anchor: item.anchor } : {}), name: item.name };
}

function matchRegistry(text: string, registry: PulseRegistry): IrisToolCall | null {
  const { rest: said, verb } = withoutVerb(text);
  let rest = said.replace(ART, '').replace(/ (?:app|application|aplicacion|aplicacio)$/, '');
  const settings = SETTINGS_AFTER.exec(rest) ?? SETTINGS_BEFORE.exec(rest);
  if (settings) rest = settings[1]!.replace(ART, '');
  // a sentence is a question for a model, not the name of something
  const words = rest.split(' ').length;
  if (words > (verb || settings ? 5 : 3)) return null;
  const found = registry.find(rest, !verb && !settings, settings ? 'panel' : undefined);
  return found ? callFor(found.item) : null;
}

export function matchPulse(input: string, registry: PulseRegistry, lang: string): IrisToolCall | null {
  const text = normalise(input);
  return matchRules(text, lang) ?? (text && text.length <= 80 ? matchRegistry(text, registry) : null);
}
