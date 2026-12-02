/**
 * Arithmetic and unit conversions for Iris Pulse. A small parser of its own: what the user
 * types is never run as code.
 */

/** "2,5" is two and a half in Spanish and Catalan; "1,000" is a thousand in English. */
export function normaliseNumbers(text: string, lang: string): string {
  if (lang === 'en') return text.replace(/(\d),(?=\d{3}(\D|$))/g, '$1');
  return text.replace(/(\d)\.(?=\d{3}(\D|$))/g, '$1').replace(/(\d),(?=\d)/g, '$1.');
}

/** Words for operators (accents already removed). */
const WORDS: [RegExp, string][] = [
  [/\b(multiplied by|times|multiplicado por|multiplicat per)\b/g, '*'],
  [/\b(divided by|dividido (por|entre)|dividit (per|entre)|entre)\b/g, '/'],
  [/\b(plus|mas|mes)\b/g, '+'],
  [/\b(minus|menos|menys)\b/g, '-'],
  [/\b(to the power of|elevado a|elevat a)\b/g, '^'],
  [/\b(square root of|raiz cuadrada de|arrel quadrada de)\s*(\d+(\.\d+)?)/g, 'sqrt($2)'],
  [/(\d)\s*(percent of|por ciento de|per cent de|% of|% de|% del)\s*/g, '$1/100*'],
  [/(\d)\s*(x|por|per)\s*(?=\d|\()/g, '$1*'],
  [/×/g, '*'],
  [/÷/g, '/'],
];

export function toExpression(text: string): string {
  let out = text;
  for (const [re, to] of WORDS) out = out.replace(re, to);
  return out.replace(/\s+/g, '');
}

/** The value of an expression with + - * / ^ ( ) sqrt(), or null if it isn't one. */
export function evaluateExpression(src: string): number | null {
  if (src.length > 200 || !/^(sqrt|[\d.+\-*/^()%])+$/.test(src)) return null;
  const tokens = src.match(/sqrt|\d+(\.\d+)?|\.\d+|./g) ?? [];
  let i = 0;
  let depth = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];
  const fail = (): never => {
    throw new Error('not an expression');
  };
  const expr = (): number => {
    if (++depth > 40) fail();
    let v = term();
    while (peek() === '+' || peek() === '-') v = take() === '+' ? v + term() : v - term();
    depth -= 1;
    return v;
  };
  const term = (): number => {
    let v = unary();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = take();
      const r = unary();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const unary = (): number => {
    if (peek() === '-') return take(), -unary();
    if (peek() === '+') return take(), unary();
    return power();
  };
  const power = (): number => {
    const base = atom();
    return peek() === '^' ? (take(), base ** unary()) : base;
  };
  const atom = (): number => {
    const t = take();
    if (t === '(') {
      const v = expr();
      return take() === ')' ? v : fail();
    }
    if (t === 'sqrt') return take() === '(' ? ((v) => (take() === ')' ? Math.sqrt(v) : fail()))(expr()) : fail();
    return t !== undefined && /^[\d.]/.test(t) ? Number(t) : fail();
  };
  try {
    const v = expr();
    return i === tokens.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ units

interface Unit {
  dim: 'length' | 'mass' | 'volume' | 'data' | 'speed' | 'temperature';
  /** Multiplier to the dimension's base unit (temperature is handled apart). */
  factor: number;
  symbol: string;
  names: string[];
}

const u = (dim: Unit['dim'], factor: number, symbol: string, names: string): Unit => ({ dim, factor, symbol, names: names.split('|') });

const UNITS: Unit[] = [
  u('length', 0.001, 'mm', 'mm|millimeter|millimeters|millimetre|millimetres|milimetro|milimetros|milimetre|milimetres'),
  u('length', 0.01, 'cm', 'cm|centimeter|centimeters|centimetre|centimetres|centimetro|centimetros'),
  u('length', 1, 'm', 'm|meter|meters|metre|metres|metro|metros'),
  u('length', 1000, 'km', 'km|kilometer|kilometers|kilometre|kilometres|kilometro|kilometros|quilometre|quilometres'),
  u('length', 0.0254, 'in', 'in|inch|inches|pulgada|pulgadas|polzada|polzades'),
  u('length', 0.3048, 'ft', 'ft|foot|feet|pie|pies|peu|peus'),
  u('length', 0.9144, 'yd', 'yd|yard|yards|yarda|yardas|iarda|iardes'),
  u('length', 1609.344, 'mi', 'mi|mile|miles|milla|millas|milles'),
  u('mass', 0.000001, 'mg', 'mg|milligram|milligrams|miligramo|miligramos|mil·ligram|mil·ligrams'),
  u('mass', 0.001, 'g', 'g|gram|grams|gramo|gramos'),
  u('mass', 1, 'kg', 'kg|kilo|kilos|kilogram|kilograms|kilogramo|kilogramos|quilo|quilos'),
  u('mass', 0.028349523125, 'oz', 'oz|ounce|ounces|onza|onzas|unca|unces'),
  u('mass', 0.45359237, 'lb', 'lb|lbs|pound|pounds|libra|libras|lliura|lliures'),
  u('volume', 0.001, 'ml', 'ml|milliliter|milliliters|millilitre|millilitres|mililitro|mililitros'),
  u('volume', 1, 'l', 'l|liter|liters|litre|litres|litro|litros'),
  u('volume', 3.785411784, 'gal', 'gal|gallon|gallons|galon|galones|galo|galons'),
  u('data', 1, 'B', 'b|byte|bytes'),
  u('data', 1e3, 'KB', 'kb|kilobyte|kilobytes'),
  u('data', 1e6, 'MB', 'mb|megabyte|megabytes'),
  u('data', 1e9, 'GB', 'gb|gigabyte|gigabytes'),
  u('data', 1e12, 'TB', 'tb|terabyte|terabytes'),
  u('data', 1024, 'KiB', 'kib'),
  u('data', 1024 ** 2, 'MiB', 'mib'),
  u('data', 1024 ** 3, 'GiB', 'gib'),
  u('data', 1024 ** 4, 'TiB', 'tib'),
  u('speed', 1 / 3.6, 'km/h', 'km/h|kmh|kph'),
  u('speed', 0.44704, 'mph', 'mph'),
  u('speed', 1, 'm/s', 'm/s'),
  u('temperature', 1, '°C', 'c|°c|celsius|centigrade|grados celsius|graus celsius'),
  u('temperature', 1, '°F', 'f|°f|fahrenheit|grados fahrenheit|graus fahrenheit'),
  u('temperature', 1, 'K', 'k|kelvin|kelvins'),
];

const BY_NAME = new Map<string, Unit>(UNITS.flatMap((x) => x.names.map((n) => [n, x] as [string, Unit])));

export const unitSymbol = (name: string): string | null => BY_NAME.get(name.trim())?.symbol ?? null;

/** Null when either unit is unknown or they measure different things. */
export function convert(value: number, from: string, to: string): number | null {
  const a = BY_NAME.get(from.trim());
  const b = BY_NAME.get(to.trim());
  if (!a || !b || a.dim !== b.dim || !Number.isFinite(value)) return null;
  if (a.dim === 'temperature') {
    const celsius = a.symbol === '°C' ? value : a.symbol === '°F' ? ((value - 32) * 5) / 9 : value - 273.15;
    return b.symbol === '°C' ? celsius : b.symbol === '°F' ? (celsius * 9) / 5 + 32 : celsius + 273.15;
  }
  return (value * a.factor) / b.factor;
}
