import type { IrisMetric, IrisService, IrisSwitch, IrisToolCall } from '../../../../shared/iris';
import { convert, evaluateExpression, normaliseNumbers, toExpression, unitSymbol } from './math';

/**
 * Iris Pulse, stage 1: compiled regular expressions that read a command in English, Spanish
 * or Catalan into a typed tool call. Every pattern covers the WHOLE sentence: "how do I turn
 * off bluetooth in the kernel?" is a question for a model, not a command. When in doubt, no
 * match.
 */

/** Lower case, no accents, no greeting, no "please", no final punctuation. */
export function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    // NFD leaves the Catalan middle dot (l·l) and the degree sign alone
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^[\s¿¡]+/, '')
    .replace(/[\s?!.]+$/, '')
    .replace(/^(?:(?:hey|ok|okay|oye|ei|hola),? )?iris[,:]? /, '')
    .replace(/^(?:(?:can|could|would) you |please |por favor,? |si us plau,? |sisplau,? )+/, '')
    .replace(/,? (?:please|por favor|si us plau|sisplau|for me|ahora|now|ara)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** An optional article. */
const ART = "(?:(?:the|my|el|la|los|las|els|les|al|del) |l')?";

type Rule = [RegExp, (m: RegExpExecArray, lang: string) => IrisToolCall | null];
const rx = (s: string) => new RegExp(`^(?:${s})$`);

// ------------------------------------------------------------------ switches

const TARGETS: [IrisSwitch, string, boolean?][] = [
  ['wifi', '(?:wi-?fi|wireless|wlan)(?: network)?|red wi-?fi|xarxa wi-?fi'],
  ['bluetooth', 'bluetooth|bt'],
  ['nightlight', 'night ?light|night shift|luz nocturna|llum nocturna|modo noche|modo nocturno|mode nit|mode nocturn'],
  ['dnd', "do not disturb|don't disturb|dnd|(?:modo |mode )?no molest(?:ar|is|eu|en)|(?:modo|mode) concentracion?|focus mode"],
  ['gaming', 'gam(?:e|ing) ?mode|modo (?:juego|gaming)|mode (?:de )?(?:joc|gaming)'],
  // third field: what "on" means for the dark-mode switch
  ['dark', 'dark (?:mode|theme)|(?:modo|tema) oscuro|(?:mode|tema) fosc', true],
  ['dark', 'light (?:mode|theme)|(?:modo|tema) claro|(?:mode|tema) clar', false],
];

const ON = '(?:turn on|switch on|enable|activate|start|activa(?:r)?|enciende|encender|conecta|activa\'m|encen|engega|connecta|pon|posa)';
const OFF = '(?:turn off|switch off|disable|deactivate|stop|desactiva(?:r)?|apaga(?:r)?|desconecta|quita|desconnecta|treu|atura)';
const TOGGLE = '(?:toggle|alterna|commuta)';

const SWITCH_RULES: Rule[] = TARGETS.flatMap(([target, names, onMeans]): Rule[] => {
  const set = (on: boolean | 'toggle'): IrisToolCall => ({ tool: 'switch', target, value: on === 'toggle' ? 'toggle' : on === (onMeans ?? true) });
  const T = `(?:${names})`;
  const rules: Rule[] = [
    [rx(`${ON} ${ART}${T}`), () => set(true)],
    [rx(`${OFF} ${ART}${T}`), () => set(false)],
    [rx(`${TOGGLE} ${ART}${T}`), () => set('toggle')],
    [rx(`(?:(?:turn|switch|set) )?${ART}${T} on`), () => set(true)],
    [rx(`(?:(?:turn|switch|set) )?${ART}${T} off`), () => set(false)],
  ];
  // "switch to light mode", and "dark mode" said on its own
  if (target === 'dark') rules.push([rx(`(?:(?:switch|change|set|go)(?: it)?(?: to)? |(?:cambia|canvia|pasa|passa)(?: al?)? )?${ART}${T}`), () => set(true)]);
  return rules;
});

// ------------------------------------------------------------------ volume and brightness

const LEVELS: ['volume' | 'brightness', string][] = [
  ['volume', '(?:sound |audio )?volume|volumen|volum'],
  ['brightness', '(?:(?:screen|display) )?brightness(?: of the screen)?|brillo(?: de (?:la )?pantalla)?|brillantor(?: de la pantalla)?'],
];
const UP = '(?:turn up|raise|increase|sube|subir|aumenta|apuja|puja|augmenta)';
const DOWN = '(?:turn down|lower|decrease|reduce|dim|baja|bajar|disminuye|abaixa|baixa|redueix)';
const SET = '(?:set|change|put|turn|make|pon|ajusta|cambia|posa|canvia)';
const PCT = '(?: ?(?:%|percent|por ciento|per cent))?';
const STEP = 10;
const level = (tool: 'volume' | 'brightness', percent: number, relative: boolean): IrisToolCall | null =>
  Math.abs(percent) <= 150 ? { tool, percent, relative } : null;

const LEVEL_RULES: Rule[] = LEVELS.flatMap(([tool, names]): Rule[] => {
  const T = `${ART}(?:${names})`;
  return [
    // "set volume to 65%", "brightness 40", "turn up the volume to 80"
    [rx(`(?:(?:${SET}|${UP}|${DOWN}) )?${T} (?:to |at |al? )(?:the |el )?(\\d{1,3})${PCT}`), (m) => level(tool, Number(m[1]), false)],
    [rx(`(?:${SET} )?${T} (\\d{1,3})${PCT}`), (m) => level(tool, Number(m[1]), false)],
    [rx(`${UP} ${T}(?: (?:by |en )?(\\d{1,3})${PCT})?`), (m) => level(tool, Number(m[1] ?? STEP), true)],
    [rx(`${DOWN} ${T}(?: (?:by |en )?(\\d{1,3})${PCT})?`), (m) => level(tool, -Number(m[1] ?? STEP), true)],
    [rx(`(?:turn )?${T} (up|down)`), (m) => level(tool, m[1] === 'up' ? STEP : -STEP, true)],
  ];
});

const mute = (value: boolean | 'toggle'): IrisToolCall => ({ tool: 'switch', target: 'mute', value });
const MUTE_RULES: Rule[] = [
  [rx(`(?:mute|silence|silencia(?:r)?)(?: ${ART}(?:sound|audio|volume|sonido|volumen|so|volum))?`), () => mute(true)],
  [rx(`unmute(?: ${ART}(?:sound|audio|volume))?|(?:quita el silencio|activa el sonido|activa el so|treu el silenci)`), () => mute(false)],
];

// ------------------------------------------------------------------ media

const THING = `(?: ${ART}(?:music|video|song|track|playback|musica|cancion|canco|pista|reproduccion|reproduccio))`;
const MEDIA_RULES: Rule[] = [
  [rx(`(?:pause|pausa)${THING}?`), () => ({ tool: 'media', command: 'pause' })],
  [rx(`(?:play|resume)${THING}?|(?:reproduce|reanuda|reprodueix|repren)${THING}`), () => ({ tool: 'media', command: 'play' })],
  [rx(`(?:next|skip)(?: (?:the |this )?(?:song|track))|(?:siguiente (?:cancion|pista)|seguent (?:canco|pista))`), () => ({ tool: 'media', command: 'next' })],
  [rx(`previous (?:song|track)|(?:cancion|pista) anterior|(?:canco|pista) anterior`), () => ({ tool: 'media', command: 'previous' })],
];

// ------------------------------------------------------------------ timers and alarms

const UNIT = '(?:h|hr|hrs|hours?|horas?|hores|min|mins|minutes?|minutos?|minuts?|m|s|secs?|seconds?|segundos?|segons?)';
const PART = `\\d{1,4}(?:[.,]\\d{1,2})? ?${UNIT}`;
const DURATION = `(${PART}(?:(?: and | y | i |, | )?${PART}){0,2})`;
const TIMER = '(?:timer|temporizador|temporitzador|cuenta atras|compte enrere)';
const MAKE = "(?:(?:set|start|create|pon(?:me)?|crea|inicia|posa(?:'m)?) )?(?:(?:a|an|un|una) )?";

/** "1 h 30 min" in seconds. */
export function parseDuration(text: string): number {
  let total = 0;
  for (const m of text.matchAll(new RegExp(`(\\d+(?:[.,]\\d+)?) ?(${UNIT})(?![a-z])`, 'g'))) {
    const n = Number(m[1]!.replace(',', '.'));
    total += n * (m[2]!.startsWith('h') ? 3600 : m[2]!.startsWith('m') ? 60 : 1);
  }
  return Math.round(total);
}

const timer = (text: string): IrisToolCall | null => {
  const seconds = parseDuration(text);
  return seconds > 0 && seconds <= 24 * 3600 ? { tool: 'timer.set', seconds } : null;
};

/** The seconds from `now` to the next time the clock shows hh:mm. */
export function secondsUntil(hours: number, mins: number, now: Date): number {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, mins);
  if (at <= now) at.setDate(at.getDate() + 1);
  return Math.max(1, Math.round((at.getTime() - now.getTime()) / 1000));
}

const TIMER_RULES: Rule[] = [
  [
    rx(`(?:cancel|stop|delete|clear|cancela|borra|cancel·la|cancella|atura|esborra) (?:(?:the|all|my|el|la|els|les|todos los|todas las|tots els|totes les) )*(?:timers?|alarms?|temporizador(?:es)?|alarmas?|temporitzadors?|alarmes)`),
    () => ({ tool: 'timer.cancel' }),
  ],
  [rx(`${MAKE}${TIMER}(?: (?:for|of|de|a|per|durant))? ${DURATION}`), (m) => timer(m[1]!)],
  [rx(`${MAKE}${DURATION} ${TIMER}`), (m) => timer(m[1]!)],
  [
    rx(`(?:${MAKE}(?:alarm|alarma|despertador)(?: (?:for|at|a las|a la|a les|para las|per a les|a))?|wake me(?: up)? at|despiertame a las|desperta'm a les) (\\d{1,2})(?:[:.h](\\d{2}))? ?(a\\.?m\\.?|p\\.?m\\.?)?`),
    (m) => {
      let hours = Number(m[1]);
      const mins = Number(m[2] ?? 0);
      if (m[3]) {
        if (hours < 1 || hours > 12) return null;
        hours = (hours % 12) + (m[3].startsWith('p') ? 12 : 0);
      }
      if (hours > 23 || mins > 59) return null;
      return { tool: 'timer.set', seconds: secondsUntil(hours, mins, new Date()), alarm: `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}` };
    },
  ],
];

// ------------------------------------------------------------------ questions

const ASK = "(?:(?:what(?:'s| is)|show(?: me)?|check|how(?:'s| is)|how much|cual es|muestra(?:me)?|como esta|cuanta|cuanto|que|quina es|quin es|mostra(?:'m)?|com esta|quanta|quant) )?";
const MINE = '(?:(?:is )?(?:my |the |la |el |mi |la meva |el meu ))?';
const TAIL = '(?: (?:is )?(?:left|free|available|do i have(?: left)?|have i got|queda|me queda|em queda|libre|lliure|tengo|tinc))*';

const METRICS: [IrisMetric, string][] = [
  ['cpuTemp', '(?:cpu|processor) temp(?:erature)?|temperatura (?:de la |del )?(?:cpu|procesador|processador)'],
  ['gpuTemp', '(?:gpu|graphics(?: card)?) temp(?:erature)?|temperatura (?:de la )?(?:gpu|grafica|targeta grafica|tarjeta grafica)'],
  ['vram', '(?:free )?(?:vram|video memory)(?: usage)?|memoria de video(?: libre| lliure)?'],
  ['battery', 'battery(?: level| percentage| status| life)?|(?:nivel de (?:la )?|nivell de (?:la )?)?bateria'],
  ['ram', '(?:free )?(?:ram|memory)(?: usage)?|memoria(?: ram)?(?: libre| lliure| disponible)?'],
  ['disk', '(?:free )?(?:disk|storage)(?: space)?|espacio (?:libre )?(?:en (?:el )?)?disco|espai (?:lliure )?(?:al |en el )?disc'],
];

const QUESTION_RULES: Rule[] = [
  ...METRICS.map(([metric, names]): Rule => [rx(`${ASK}${MINE}(?:${names})${TAIL}`), () => ({ tool: 'telemetry', metric })]),
  [
    rx(
      "(?:(?:what(?:'s| is)|show|check|which is) )?(?:(?:my|the) )?(?:current )?security level|(?:what|which) security level(?: am i (?:on|at)| is (?:this|set))?|(?:(?:cual es|que|muestra) )?(?:(?:mi|el) )?nivel de seguridad(?: actual| tengo)?|(?:(?:quin es|quin|mostra) )?(?:(?:el meu|el) )?nivell de seguretat(?: actual| tinc)?"
    ),
    () => ({ tool: 'security.status' }),
  ],
];

const SERVICE: Record<string, IrisService> = { bluetooth: 'bluetooth', printing: 'cups', cups: 'cups', ssh: 'ssh' };
const SERVICE_RULES: Rule[] = [
  [
    rx(`(?:restart|reinicia(?:r)?) ${ART}(?:(bluetooth|printing|cups|ssh) service|(?:servicio|servei) (?:de )?(bluetooth|cups|ssh))`),
    (m) => ({ tool: 'service.restart', service: SERVICE[(m[1] ?? m[2])!]! }),
  ],
];

const RULES: Rule[] = [...TIMER_RULES, ...SERVICE_RULES, ...SWITCH_RULES, ...LEVEL_RULES, ...MUTE_RULES, ...MEDIA_RULES, ...QUESTION_RULES];

// ------------------------------------------------------------------ sums and conversions

const SUM_ASK = /^(?:(?:what(?:'s| is)|calculate|compute|how much is|cuanto (?:es|son)|calcula|quant (?:es|fa|son)) )/;
const CONVERT = /^(?:(?:convert|convierte|converteix|what(?:'s| is)|cuanto (?:es|son)|quant (?:es|son)) )?(-?\d+(?:\.\d+)?) ?([a-z°·/ ]+?) (?:to|in|into|a|en) ([a-z°·/ ]+)$/;

function sum(text: string, lang: string): IrisToolCall | null {
  const body = normaliseNumbers(text.replace(SUM_ASK, ''), lang);
  const expression = toExpression(body);
  // a lone number isn't a sum
  if (!/\d/.test(expression) || !/[+*/^%]|\d-|\)-|sqrt/.test(expression)) return null;
  return evaluateExpression(expression) === null ? null : { tool: 'math', expression };
}

function conversion(text: string, lang: string): IrisToolCall | null {
  const m = CONVERT.exec(normaliseNumbers(text, lang));
  if (!m) return null;
  const value = Number(m[1]);
  const from = m[2]!.trim();
  const to = m[3]!.trim();
  return unitSymbol(from) && unitSymbol(to) && convert(value, from, to) !== null ? { tool: 'convert', value, from, to } : null;
}

/** The command in `text` (already normalised), or null. */
export function matchRules(text: string, lang: string): IrisToolCall | null {
  if (!text || text.length > 160) return null;
  for (const [re, make] of RULES) {
    const m = re.exec(text);
    if (!m) continue;
    const call = make(m, lang);
    if (call) return call;
  }
  return conversion(text, lang) ?? sum(text, lang);
}
