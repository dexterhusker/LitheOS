import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IRIS_ACTIVE, IRIS_API_KEY, IRIS_ENDPOINT, irisTierInfo, type IrisContinueResult, type IrisTierId } from '../../../shared/iris';

/**
 * The Continue extension (VS Code, VSCodium) pointed at Iris: ~/.continue/config.yaml.
 * (The specification shows the older config.json; Continue ignores that one as soon as a
 * config.yaml exists, so the YAML file is what is written.) The editor gets the inference
 * endpoint only — never Iris's system tools.
 */

const MARK = '# Written by LitheOS (Settings → Iris AI).';

const model = (name: string, id: string, roles: string[]) =>
  [`  - name: ${name}`, '    provider: openai', `    model: ${id}`, `    apiBase: ${IRIS_ENDPOINT}`, `    apiKey: ${IRIS_API_KEY}`, '    roles:', ...roles.map((r) => `      - ${r}`)].join('\n');

export function continueYaml(installed: IrisTierId[], selected: IrisTierId | '', split: boolean): string {
  const chat = ['chat', 'edit', 'apply'];
  const models = [model('Iris Active (follows LitheOS)', IRIS_ACTIVE, chat)];
  for (const id of installed) models.push(model(irisTierInfo(id).name, id, chat));
  // autocomplete asks at every pause in typing: only worth it with Iris1B, and only when it
  // doesn't push the chat model out of memory each time
  const autocomplete = installed.includes('iris-1b') && (split || selected === 'iris-1b' || installed.length === 1);
  if (autocomplete) models.push(model(`${irisTierInfo('iris-1b').name} Autocomplete`, 'iris-1b', ['autocomplete']));
  return [
    MARK,
    '# Iris answers on this computer only; nothing is sent anywhere.',
    ...(installed.includes('iris-1b') && !autocomplete ? ['# No autocomplete model: it would swap models in and out of memory as you type.'] : []),
    'name: LitheOS Iris',
    'version: 1.0.0',
    'schema: v1',
    'models:',
    ...models,
    '',
  ].join('\n');
}

/**
 * Writes the file. A config the user made (or changed so much our first line is gone) is only
 * replaced with `overwrite`, and a copy of it is kept.
 */
export function writeContinueConfig(home: string, text: string, overwrite: boolean): IrisContinueResult {
  const file = path.join(home, '.continue', 'config.yaml');
  try {
    let backup: string | null = null;
    if (existsSync(file) && !readFileSync(file, 'utf8').startsWith(MARK)) {
      if (!overwrite) return { ok: false, error: 'exists', path: file };
      backup = `${file}.before-lithe`;
      for (let i = 2; existsSync(backup); i += 1) backup = `${file}.before-lithe-${i}`;
      copyFileSync(file, backup);
    }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    return { ok: true, path: file, backup };
  } catch (e) {
    console.error('[iris] cannot write the Continue config:', (e as Error).message);
    return { ok: false, error: 'failed', path: file };
  }
}
