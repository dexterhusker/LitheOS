/**
 * Iris's tests (scripts/test-iris.sh bundles and runs this in WSL): the real modules of
 * system/services/iris with pretend hardware, a stand-in llama-server process, a local file
 * server, and the policy files the real lithe-security writes.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { translate, type Language, type TranslationKey } from '../../shared/i18n';
import ca from '../../shared/i18n/ca.json';
import en from '../../shared/i18n/en.json';
import es from '../../shared/i18n/es.json';
import { EDITIONS, editionInfo, editionPackages, type Edition } from '../../shared/editions';
import {
  compatOf,
  IRIS_ACCESS,
  IRIS_CAPABILITIES,
  IRIS_CUSTOM_CAPS,
  type IrisAccess,
  type IrisCustomCap,
  type IrisPermissions,
  IRIS_METRICS,
  IRIS_SOURCES,
  IRIS_SWITCHES,
  IRIS_TIERS,
  IRIS_VOICE_MODEL_IDS,
  IRIS_VOICE_MODELS,
  IRIS_WHISPER,
  validWakePhrase,
  wakePhrase,
  IRIS_TIER_IDS,
  recommendTier,
  type IrisAuditEntry,
  type IrisPolicy,
  type IrisState,
  type IrisTierId,
  type IrisToolCall,
} from '../../shared/iris';
import { settingsDefaults } from '../../shared/settingsSchema';
import { cleanTerminal, collectFile, collectFolder } from '../../system/services/iris/attachments';
import { classify, pickTier } from '../../system/services/iris/auto';
import { assistantHistory, looksLikeFakeTool, stripFakeTool } from '../../system/services/iris/toolhistory';
import { AuditLedger } from '../../system/services/iris/audit';
import { CHAT_WAIT, IrisChat, speakable, withoutThinking } from '../../system/services/iris/chat';
import { lineDiff } from '../../system/services/iris/diff';
import { modelTools, permissionsPrompt, toCall } from '../../system/services/iris/modeltools';
import { toWav } from '../../system/services/iris/voice/audio';
import { VoiceController, type VoiceDeps } from '../../system/services/iris/voice/controller';
import { commandMic, commandTts, whisperTranscribe } from '../../system/services/iris/voice/devices';
import { VoiceDetector } from '../../system/services/iris/voice/vad';
import { cleanTranscript, matchWake } from '../../system/services/iris/voice/wake';
import { continueYaml, writeContinueConfig } from '../../system/services/iris/continue';
import { IrisCore, type IrisSettings } from '../../system/services/iris/core';
import { download, DownloadError, type DownloadOptions } from '../../system/services/iris/download';
import { locateExisting, resolveTarget } from '../../system/services/iris/files';
import { ModelStore, VoiceStore } from '../../system/services/iris/models';
import { accessOf, capabilityStates, customPolicy, defaultPolicy, evaluate, loadPolicy, parseCustom, parsePolicy, widens } from '../../system/services/iris/policy';
import { matchPulse } from '../../system/services/iris/pulse';
import { parseDuration, secondsUntil } from '../../system/services/iris/pulse/grammar';
import { convert, evaluateExpression } from '../../system/services/iris/pulse/math';
import { PulseRegistry, type RegistryItem } from '../../system/services/iris/pulse/registry';
import { IrisRouter } from '../../system/services/iris/router';
import { extractRuntime, extractWhisper, fakeBackend, findRuntime, findWhisper, llamaArgs, llamaBackend, type Backend } from '../../system/services/iris/runtime';
import { ToolRunner, validCall, type AppsBridge, type ToolContext, type ToolHost } from '../../system/services/iris/tools';
import { APP_INTENTS, DEFAULT_APP_ACCESS, GRAPH_APPS, type AppAccessMap, type GraphApp, type GraphEntity, type IntentVerb, type TaskItem, type TaskView } from '../../shared/graph';
import { wantsTools } from '../../shared/irisWork';
import { SETTINGS } from '../../shared/settingsSchema';
import { isProtectedPackage, NATIVE_APPS, nativeByPackage, validPackageName } from '../../shared/store';
import { counts, dayOf, dueDate, extractTaskTitles, inView, isOverdue, normalizeDue, parseDue, sortTasks } from '../../shared/tasks';
import { describeProcesses, cpuPercent, mayEnd, parseFailedUnits, parseNvidiaXml, parseStat, parseStatus, totalTicks } from '../../system/services/activity/procfs';
import { ContextTracker, describeContext } from '../../system/services/graph/awareness';
import { ftsQuery, PersonalGraph } from '../../system/services/graph/db';
import { IntentRegistry, validIntent } from '../../system/services/graph/intents';
import { fileNameFor, freeName, listNotes, noteEntity, notePath, previewOf, writeNote } from '../../system/services/notes/files';
import { cleanAnnotations, describeFile, kindOf } from '../../system/services/preview/kinds';
import { parseAppstream, parseDownloadSize, parseDpkgInstalled, parseFlatpak, parseUpgradable, readAppstream } from '../../system/services/store/catalog';
import { TaskStore } from '../../system/services/tasks/store';

declare const __PANELS__: { page: string; anchor?: string; label: string; kw?: string }[];

const REPO = process.env.IRIS_REPO!;
const TMP = mkdtempSync(path.join(os.tmpdir(), 'iris-test-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const dir = (name: string) => {
  const d = path.join(TMP, name);
  mkdirSync(d, { recursive: true });
  return d;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    await sleep(20);
  }
}

// ------------------------------------------------------------------ a registry like a real one

const words = (lang: Language, key: string) => translate(lang, key as TranslationKey).split(',').map((w) => w.trim());
const app = (id: string, name: string, ...keywords: string[]): RegistryItem => ({ kind: 'app', id, name, names: [name], keywords });
function registry(lang: Language, extra: RegistryItem[] = []): PulseRegistry {
  const lithe = (id: string, key: TranslationKey) => app(`lithe:${id}`, translate(lang, key), id);
  return new PulseRegistry([
    lithe('terminal', 'app.terminal' as TranslationKey),
    lithe('files', 'app.files'),
    lithe('settings', 'app.settings' as TranslationKey),
    app('firefox-esr.desktop', 'Firefox ESR', 'browser', 'web', 'Web Browser', 'internet'),
    app('org.gimp.GIMP.desktop', 'GNU Image Manipulation Program', 'GIMP', 'graphics'),
    app('vlc.desktop', 'VLC media player', 'video', 'player', 'vlc'),
    app('steam.desktop', 'Steam', 'games', 'steam'),
    app('htop.desktop', 'Htop', 'process', 'system', 'htop'),
    ...extra,
    ...__PANELS__.map((p): RegistryItem => ({
      kind: 'panel',
      id: p.page,
      anchor: p.anchor,
      name: translate(lang, p.label as TranslationKey),
      names: [...new Set([translate(lang, p.label as TranslationKey), translate('en', p.label as TranslationKey)])],
      keywords: p.kw ? [...new Set([...words(lang, p.kw), ...words('en', p.kw)])] : [],
    })),
  ]);
}
const registries = { en: registry('en'), es: registry('es'), ca: registry('ca') };
const say = (text: string, lang: Language = 'en') => matchPulse(text, registries[lang], lang);

// ------------------------------------------------------------------ Iris Pulse

const sw = (target: string, value: boolean | 'toggle') => ({ tool: 'switch', target, value });
const COMMANDS: [Language, string, object][] = [
  ['en', 'turn off bluetooth', sw('bluetooth', false)],
  ['en', 'Turn the Wi-Fi on.', sw('wifi', true)],
  ['en', 'hey iris, turn on wifi please', sw('wifi', true)],
  ['en', 'toggle bluetooth', sw('bluetooth', 'toggle')],
  ['en', 'switch to light mode', sw('dark', false)],
  ['en', 'dark mode', sw('dark', true)],
  ['en', 'disable dark mode', sw('dark', false)],
  ['en', 'turn off light mode', sw('dark', true)],
  ['en', 'night light on', sw('nightlight', true)],
  ['en', 'enable do not disturb', sw('dnd', true)],
  ['en', 'turn on gaming mode', sw('gaming', true)],
  ['es', 'apaga el bluetooth', sw('bluetooth', false)],
  ['es', 'Activa el modo oscuro', sw('dark', true)],
  ['es', 'desactiva la luz nocturna', sw('nightlight', false)],
  ['es', 'pon el modo no molestar', sw('dnd', true)],
  ['es', 'activa el modo juego', sw('gaming', true)],
  ['ca', 'apaga el Wi-Fi', sw('wifi', false)],
  ['ca', 'activa el mode fosc', sw('dark', true)],
  ['ca', 'canvia al mode clar', sw('dark', false)],
  ['ca', 'engega el bluetooth', sw('bluetooth', true)],
  ['ca', 'desactiva la llum nocturna', sw('nightlight', false)],
  ['ca', 'activa el mode de joc', sw('gaming', true)],
  ['en', 'set volume to 65%', { tool: 'volume', percent: 65, relative: false }],
  ['en', 'brightness 40', { tool: 'brightness', percent: 40, relative: false }],
  ['en', 'turn up the volume', { tool: 'volume', percent: 10, relative: true }],
  ['en', 'lower brightness by 25', { tool: 'brightness', percent: -25, relative: true }],
  ['en', 'volume down', { tool: 'volume', percent: -10, relative: true }],
  ['es', 'sube el volumen a 80', { tool: 'volume', percent: 80, relative: false }],
  ['es', 'baja el brillo', { tool: 'brightness', percent: -10, relative: true }],
  ['ca', 'posa el volum al 30%', { tool: 'volume', percent: 30, relative: false }],
  ['ca', 'abaixa la brillantor', { tool: 'brightness', percent: -10, relative: true }],
  ['en', 'mute', sw('mute', true)],
  ['en', 'unmute', sw('mute', false)],
  ['es', 'silencia el sonido', sw('mute', true)],
  ['en', 'pause the music', { tool: 'media', command: 'pause' }],
  ['en', 'next song', { tool: 'media', command: 'next' }],
  ['es', 'siguiente canción', { tool: 'media', command: 'next' }],
  ['ca', 'pausa la música', { tool: 'media', command: 'pause' }],
  ['en', 'what is my security level?', { tool: 'security.status' }],
  ['en', 'what security level am I on', { tool: 'security.status' }],
  ['es', '¿Cuál es el nivel de seguridad?', { tool: 'security.status' }],
  ['ca', 'quin és el nivell de seguretat', { tool: 'security.status' }],
  ['en', 'set a timer for 5 minutes', { tool: 'timer.set', seconds: 300 }],
  ['en', 'timer 1 h 30 min', { tool: 'timer.set', seconds: 5400 }],
  ['en', '90 second timer', { tool: 'timer.set', seconds: 90 }],
  ['es', 'pon un temporizador de 10 minutos', { tool: 'timer.set', seconds: 600 }],
  ['ca', "posa un temporitzador de 2 hores", { tool: 'timer.set', seconds: 7200 }],
  ['en', 'set an alarm for 7:30', { tool: 'timer.set', alarm: '07:30' }],
  ['en', 'wake me up at 6 pm', { tool: 'timer.set', alarm: '18:00' }],
  ['es', 'pon una alarma a las 8:15', { tool: 'timer.set', alarm: '08:15' }],
  ['en', 'cancel all timers', { tool: 'timer.cancel' }],
  ['en', 'what is 12 * (3 + 4)', { tool: 'math', expression: '12*(3+4)' }],
  ['en', '15% of 80', { tool: 'math', expression: '15/100*80' }],
  ['en', 'calculate 7 times 8', { tool: 'math', expression: '7*8' }],
  ['es', 'cuánto es 2,5 + 4', { tool: 'math', expression: '2.5+4' }],
  ['ca', 'quant fa 100 dividit per 8', { tool: 'math', expression: '100/8' }],
  ['en', 'convert 10 km to miles', { tool: 'convert', value: 10, from: 'km', to: 'miles' }],
  ['en', '100 f in c', { tool: 'convert', value: 100, from: 'f', to: 'c' }],
  ['es', '5 millas a km', { tool: 'convert', value: 5, from: 'millas', to: 'km' }],
  ['en', 'cpu temperature', { tool: 'telemetry', metric: 'cpuTemp' }],
  ['en', "what's my gpu temp", { tool: 'telemetry', metric: 'gpuTemp' }],
  ['en', 'how much vram is free', { tool: 'telemetry', metric: 'vram' }],
  ['en', 'battery', { tool: 'telemetry', metric: 'battery' }],
  ['es', 'cuánta memoria libre queda', { tool: 'telemetry', metric: 'ram' }],
  ['ca', 'espai lliure al disc', { tool: 'telemetry', metric: 'disk' }],
  ['en', 'restart the bluetooth service', { tool: 'service.restart', service: 'bluetooth' }],
  ['en', 'open terminal', { tool: 'app.launch', appId: 'lithe:terminal' }],
  ['en', 'opn termnal', { tool: 'app.launch', appId: 'lithe:terminal' }],
  ['en', 'launch firefx', { tool: 'app.launch', appId: 'firefox-esr.desktop' }],
  ['en', 'open the browser', { tool: 'app.launch', appId: 'firefox-esr.desktop' }],
  ['en', 'gimp', { tool: 'app.launch', appId: 'org.gimp.GIMP.desktop' }],
  ['en', 'stea', { tool: 'app.launch', appId: 'steam.desktop' }],
  ['es', 'abre archivos', { tool: 'app.launch', appId: 'lithe:files' }],
  ['ca', 'obre el terminal', { tool: 'app.launch', appId: 'lithe:terminal' }],
  ['en', 'wallpaper', { tool: 'settings.open', page: 'wallpaper' }],
  ['en', 'display refresh', { tool: 'settings.open', page: 'display' }],
  ['en', 'accent', { tool: 'settings.open' }],
  ['en', 'open bluetooth settings', { tool: 'settings.open', page: 'bluetooth' }],
  ['es', 'ajustes de sonido', { tool: 'settings.open', page: 'sound' }],
  ['ca', 'fons de pantalla', { tool: 'settings.open', page: 'wallpaper' }],
];

/** Questions and chat: an LLM's job. Pulse must not act on any of these. */
const ESCALATE: [Language, string][] = [
  ['en', 'what is the meaning of life'],
  ['en', 'write me a poem about the sea'],
  ['en', 'hello there'],
  ['en', 'hi'],
  ['en', 'thanks'],
  ['en', 'no'],
  ['en', 'how do I turn off bluetooth in the linux kernel'],
  ['en', "don't turn off the wifi"],
  ['en', 'should I enable dark mode'],
  ['en', 'why is my volume so low'],
  ['en', 'turn off the computer in five minutes if idle'],
  ['en', 'open a pull request for this branch and describe the changes'],
  ['en', 'delete all my files'],
  ['en', 'rm -rf /'],
  ['en', '42'],
  ['en', 'set volume to 900'],
  ['en', 'set a timer for 0 minutes'],
  ['en', 'explain recursion'],
  ['es', 'escribe un correo para mi jefe'],
  ['es', 'por qué el cielo es azul'],
  ['ca', 'explica’m la fotosíntesi'],
  ['ca', 'com estàs avui'],
  ['en', ''],
];

describe('Iris Pulse', () => {
  for (const [lang, text, expected] of COMMANDS) {
    it(`${lang}: "${text}"`, () => {
      const got = say(text, lang) as Record<string, unknown> | null;
      assert.ok(got, 'not understood');
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(got[key], value, `${key} in ${JSON.stringify(got)}`);
    });
  }
  it('leaves questions and chat to a model', () => {
    const wrong = ESCALATE.filter(([lang, text]) => say(text, lang) !== null).map(([l, t]) => `${l} "${t}" -> ${JSON.stringify(say(t, l))}`);
    assert.deepEqual(wrong, []);
  });
  it('routes in under 1 ms (with 200 apps)', () => {
    const many = Array.from({ length: 200 }, (_, i) => app(`x${i}.desktop`, `Application ${randomBytes(4).toString('hex')} ${i}`, `tool${i}`, 'utility', `thing ${i}`));
    const big = registry('en', many);
    const corpus: string[] = [...COMMANDS.filter(([l]) => l === 'en').map(([, t]) => t), ...ESCALATE.map(([, t]) => t), 'open zzqx', 'qzvw', 'open aplication 7'];
    for (let i = 0; i < 3; i += 1) for (const text of corpus) matchPulse(text, big, 'en');
    const times: { text: string; ms: number }[] = [];
    for (const text of corpus) {
      const runs = Array.from({ length: 9 }, () => {
        const t0 = performance.now();
        matchPulse(text, big, 'en');
        return performance.now() - t0;
      }).sort((a, b) => a - b);
      times.push({ text, ms: runs[4]! });
    }
    times.sort((a, b) => a.ms - b.ms);
    const at = (q: number) => times[Math.min(times.length - 1, Math.floor(times.length * q))]!;
    console.log(`  # routing, ${big.items.length} items: median ${at(0.5).ms.toFixed(3)} ms, p90 ${at(0.9).ms.toFixed(3)} ms, slowest ${at(1).ms.toFixed(3)} ms ("${at(1).text}")`);
    console.log(`  # over 1 ms: ${times.filter((t) => t.ms > 1).map((t) => `"${t.text}" ${t.ms.toFixed(2)}`).join(', ') || 'none'}`);
    // rules, exact names and prefixes are the promise; fuzzy typo searches are reported above
    const ruled = ['turn off bluetooth', 'set volume to 65%', 'dark mode', 'what is 12 * (3 + 4)', 'open terminal'];
    for (const text of ruled) assert.ok(times.find((t) => t.text === text)!.ms < 1, `${text} took too long`);
    assert.ok(at(0.5).ms < 1, 'median over 1 ms');
  });
  it('does sums without running code', () => {
    assert.equal(evaluateExpression('2+3*4^2'), 50);
    assert.equal(evaluateExpression('-(2+3)'), -5);
    assert.equal(evaluateExpression('sqrt(81)'), 9);
    for (const bad of ['process.exit()', '1/0', '2+', '((((', 'constructor', '9'.repeat(300), `${'('.repeat(100)}1${')'.repeat(100)}`]) assert.equal(evaluateExpression(bad), null, bad);
    assert.ok(Math.abs(convert(100, 'f', 'c')! - 37.7778) < 0.001);
    assert.equal(convert(1, 'km', 'kg'), null);
    assert.equal(parseDuration('1 h and 5 min and 3 s'), 3903);
    assert.equal(secondsUntil(7, 0, new Date(2026, 0, 1, 8, 0)), 23 * 3600);
  });
});

// ------------------------------------------------------------------ hardware and editions

describe('tier names, llama-server flags and "Install empty"', () => {
  it('names the tiers with their own words', () => {
    assert.deepEqual(
      IRIS_TIERS.map((t) => [t.id, t.name]),
      [['iris-1b', 'Iris Spark'], ['iris-5b', 'Iris Core'], ['iris-13b', 'Iris Prism'], ['iris-27b', 'Iris Nova']]
    );
  });
  it('passes --threads and an 8k context; only 4 GB falls back to 4k; the card gets every layer', () => {
    const GB = 1024 ** 3;
    const spec = (gpu: boolean) => ({ tier: 'iris-5b' as const, modelPath: 'm', context: 8192, gpu });
    const flag = (a: string[], f: string) => a[a.indexOf(f) + 1];
    const big = llamaArgs(spec(true), 1, { threads: 6, ram: 16 * GB });
    assert.equal(flag(big, '--threads'), '6');
    assert.equal(flag(big, '--ctx-size'), '8192');
    assert.equal(flag(big, '--n-gpu-layers'), '-1');
    assert.equal(flag(llamaArgs(spec(false), 1, { threads: 4, ram: 16 * GB }), '--ctx-size'), '8192');
    assert.equal(flag(llamaArgs(spec(false), 1, { threads: 4, ram: 16 * GB }), '--n-gpu-layers'), '0');
    assert.equal(flag(llamaArgs({ ...spec(false), context: 32768 }, 1, { threads: 4, ram: 16 * GB }), '--ctx-size'), '8192');
    assert.equal(flag(llamaArgs(spec(true), 1, { threads: 2, ram: 3.8 * GB }), '--ctx-size'), '4096');
    assert.equal(flag(llamaArgs(spec(false), 1, { threads: 2, ram: 3.8 * GB }), '--ctx-size'), '4096');
    assert.equal(flag(llamaArgs(spec(false), 1, { threads: 0, ram: 16 * GB }), '--threads'), '1');
    assert.equal(flag(llamaArgs(spec(true), 1), '--threads'), String(Math.max(1, os.cpus().length)));
  });
  it('"Install empty" skips the recommended apps only', () => {
    for (const e of EDITIONS) {
      const full = editionPackages(e.id, []);
      const empty = editionPackages(e.id, [], true);
      assert.deepEqual(empty, { apt: e.systemPackages.apt, flatpak: e.systemPackages.flatpak }, e.id);
      for (const app of e.recommendedApps.apt) {
        assert.ok(full.apt.includes(app) && !empty.apt.includes(app), `${e.id}: ${app}`);
      }
      for (const sys of e.systemPackages.apt) assert.ok(empty.apt.includes(sys), `${e.id}: ${sys}`);
      assert.deepEqual(editionPackages(e.id, [], true), editionPackages(e.id, [], true));
    }
    assert.ok(editionPackages('gaming', ['vr'], true).apt.includes('avahi-daemon'), 'add-on daemons stay');
    assert.ok(!editionPackages('gaming', ['emulation'], true).apt.includes('retroarch'), 'add-on apps go');
  });
  it('"Install empty" keeps full Iris for every edition but Light', () => {
    const light = (id: Edition) => editionInfo(id).systemProfile.llm.light;
    assert.equal(light('light'), true);
    for (const id of ['home', 'gaming', 'studio', 'pro', 'max'] as const) {
      assert.equal(light(id), false, id);
      assert.ok(editionPackages(id, [], true).apt.length > 0, `${id} keeps its system packages`);
      assert.equal(editionPackages(id, [], true).apt.includes('firefox-esr'), false, id);
    }
    assert.ok(editionInfo('gaming').systemProfile.sysctl['vm.max_map_count']);
  });
});

describe('hardware tiers and editions', () => {
  const GiB = 1024 ** 3;
  const hw = (ram: number, vram = 0) => ({ ram: ram * GiB, vram: vram * GiB, gpu: null });
  it('suggests Iris Core for 6-8 GB of video memory', () => {
    for (const v of [5.9, 6, 7.99, 8]) assert.equal(recommendTier(hw(15.5, v)), 'iris-5b', `${v}`);
    assert.equal(recommendTier(hw(31, 11.9)), 'iris-13b');
    assert.equal(recommendTier(hw(63, 23.9)), 'iris-27b');
    assert.equal(recommendTier(hw(63)), 'iris-5b'); // no card: never more than 5B
    assert.equal(recommendTier(hw(7.6)), 'iris-1b');
    assert.equal(recommendTier(hw(3.8)), null);
    assert.equal(compatOf('iris-27b', hw(15.5, 8)), 'exceeds');
    assert.equal(compatOf('iris-13b', hw(15.5, 8)), 'heavy');
    assert.equal(compatOf('iris-1b', hw(7.6)), 'instant');
  });
  it('has the edition defaults of the specification', () => {
    const row = Object.fromEntries(EDITIONS.map((e) => [e.id, `${e.pulse}/${e.iris}`]));
    assert.deepEqual(row, { light: 'false/locked', home: 'true/optin', gaming: 'true/optin', studio: 'true/optin', pro: 'true/optin', max: 'true/default' });
  });
  it('pins every download', () => {
    for (const t of IRIS_TIERS) {
      assert.match(t.url, /^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\/.+\.gguf$/);
      assert.match(t.sha256, /^[0-9a-f]{64}$/);
      assert.ok(t.url.endsWith(`/${t.file}`));
    }
  });
});

// ------------------------------------------------------------------ the policy

const ALL = { settings: true, readFiles: true, writeFiles: true, terminal: true };
const fromHelper = (level: number): IrisPolicy => {
  const p = parsePolicy(readFileSync(path.join(process.env.IRIS_POLICIES!, `${level}.json`), 'utf8'));
  assert.ok(p, `lithe-security's level ${level} policy doesn't parse`);
  return p;
};

describe('the security level policy', () => {
  it('matches what lithe-security writes, level by level', () => {
    for (const level of [0, 1, 2, 3, 4, 5]) assert.deepEqual(defaultPolicy(level), fromHelper(level), `level ${level}`);
  });
  it('enforces the level matrix', () => {
    const cats = ['info', 'volume', 'app_launch', 'ui_toggle', 'system_setting', 'file_read', 'file_write', 'file_delete', 'shell_exec'] as const;
    const letter = { allow: 'a', confirm: 'c', deny: '-' };
    const rows = [0, 1, 2, 3, 4, 5].map((l) => cats.map((c) => letter[evaluate(c, fromHelper(l), ALL).decision]).join(''));
    assert.deepEqual(rows, [
      'aaaaaaaaa', // 0: everything, nothing asked
      'aaaaaaacc', // 1: deletes and commands ask
      'aaaac--cc', // 2: radios, deletes and commands ask; no file reading or writing
      'aaa------', // 3: media, screen, sound and apps
      'aaa------', // 4: the same, offline
      '---------', // 5: nothing
    ]);
    // 3 may download checksum-verified models; 4 is cut off
    assert.equal(fromHelper(3).allowNetworkAccess, true);
    assert.equal(fromHelper(4).allowNetworkAccess, false);
    assert.equal(fromHelper(5).enabled, false);
    // overwriting asks even where the file doesn't require it
    assert.equal(evaluate('file_write', fromHelper(1), ALL, true).decision, 'confirm');
  });
  it('lets the switches only take away', () => {
    const none = { settings: false, readFiles: false, writeFiles: false, terminal: false };
    for (const c of ['ui_toggle', 'system_setting', 'file_read', 'file_write', 'file_delete', 'shell_exec'] as const) {
      assert.equal(evaluate(c, defaultPolicy(0), none).decision, 'deny', c);
    }
    assert.deepEqual(capabilityStates(defaultPolicy(0)), { settings: 'allowed', readFiles: 'allowed', writeFiles: 'allowed', terminal: 'allowed' });
    assert.deepEqual(capabilityStates(defaultPolicy(2)), { settings: 'confirm', readFiles: 'blocked', writeFiles: 'confirm', terminal: 'confirm' });
    assert.deepEqual(capabilityStates(defaultPolicy(3)), { settings: 'blocked', readFiles: 'blocked', writeFiles: 'blocked', terminal: 'blocked' });
  });
  it('turns Iris off when the file is broken or unreadable', () => {
    for (const text of ['', '{', '{"enabled":true}', '{"securityLevel":9,"enabled":true,"allowNetworkAccess":true,"allowedToolCategories":["*"],"requireUserConfirmation":[]}', undefined]) {
      const l = loadPolicy(text, 0, null);
      assert.equal(l.policy.enabled, false, String(text));
      assert.equal(l.source, 'invalid');
    }
    assert.equal(parsePolicy('{"securityLevel":5,"enabled":true,"allowNetworkAccess":true,"allowedToolCategories":["*"],"requireUserConfirmation":[]}')!.enabled, false);
    assert.equal(loadPolicy(null, 3, null).source, 'default');
  });
});

// ------------------------------------------------------------------ tools

function fakeHost(home: string): ToolHost & { did: string[] } {
  const did: string[] = [];
  return {
    did,
    switchState: (t) => (t === 'bluetooth' ? true : false),
    setSwitch: async (t, on) => (did.push(`switch ${t} ${on}`), true),
    nightLightScheduled: () => false,
    getLevel: (k) => (k === 'volume' ? 0.5 : null),
    setLevel: (k, v) => (did.push(`${k} ${v.toFixed(2)}`), Math.min(1, v)),
    media: async (c) => (did.push(`media ${c}`), 'done'),
    appName: (id) => (id === 'lithe:terminal' ? 'Terminal' : null),
    launchApp: async (id) => (did.push(`launch ${id}`), true),
    openSettings: async (p) => (did.push(`settings ${p}`), true),
    securityLevel: () => 2,
    telemetry: async () => ({ kind: 'celsius', value: 51.4 }),
    notify: (title, body) => did.push(`notify ${title}: ${body}`),
    trash: (f) => (did.push(`trash ${path.relative(home, f)}`), rmSync(f, { recursive: true }), true),
    isProtected: (f) => f === path.join(home, 'Documents'),
    shell: async (c) => (did.push(`shell ${c}`), { code: 0, output: 'ok' }),
    restartService: async (s) => (did.push(`service ${s}`), { ok: true }),
    setDesktop: async (s, v) => (did.push(`desktop ${s} ${v}`), true),
    snapshot: () => ({ theme: 'light', accent: 'blue', keyboard: 'es', text_scale: '1', power_profile: 'balanced' }),
  };
}

function runner(level: number, answers: ('once' | 'session' | 'deny')[] = [], extra: Partial<ToolContext> = {}) {
  const home = mkdtempSync(path.join(TMP, 'home-'));
  for (const d of ['Documents', '.ssh', '.config/lithe', '.local/share/lithe']) mkdirSync(path.join(home, d), { recursive: true });
  writeFileSync(path.join(home, '.ssh/id_ed25519'), 'secret');
  writeFileSync(path.join(home, 'Documents/notes.txt'), 'notes');
  const host = fakeHost(home);
  const asked: string[] = [];
  const audit: Omit<IrisAuditEntry, 'time'>[] = [];
  const box = { policy: fromHelper(level), perms: { ...ALL } };
  const r = new ToolRunner({
    host,
    home,
    lang: () => 'en',
    policy: () => box.policy,
    perms: () => box.perms,
    locked: () => false,
    confirm: async (q) => (asked.push(q.message), answers.shift() ?? 'deny'),
    audit: (e) => audit.push(e),
    ...extra,
  });
  return { r, home, host, asked, audit, box };
}

const wifiOff: IrisToolCall = { tool: 'switch', target: 'wifi', value: false };

describe('tools', () => {
  it('refuses what the level forbids and does not touch the system', async () => {
    const { r, host, audit, asked } = runner(3);
    for (const call of [wifiOff, { tool: 'switch', target: 'dark', value: true }, { tool: 'shell.exec', command: 'id' }, { tool: 'file.read', path: 'Documents/notes.txt' }] as IrisToolCall[]) {
      const res = await r.run(call, 'iris-pulse');
      assert.equal(res.status, 'denied', call.tool);
    }
    assert.deepEqual(host.did, []);
    assert.deepEqual(asked, []);
    assert.ok(audit.every((e) => e.approval === 'blocked' && e.result === 'denied' && e.level === 3));
    assert.equal((await r.run({ tool: 'volume', percent: 65, relative: false }, 'iris-pulse')).reply, 'Volume set to 65%. (before: 50%)');
    assert.equal((await r.run({ tool: 'app.launch', appId: 'lithe:terminal' }, 'iris-pulse')).reply, 'Opened Terminal.');
  });
  it('level 2: look and sound without asking; radios after a yes', async () => {
    const { r, host, asked, audit } = runner(2, ['deny', 'once', 'once']);
    assert.equal((await r.run({ tool: 'switch', target: 'dark', value: true }, 'iris-pulse')).reply, 'Switched to Dark Mode. (before: light mode)');
    assert.equal(asked.length, 0);
    assert.equal((await r.run(wifiOff, 'iris-pulse')).status, 'cancelled');
    assert.ok(!host.did.includes('switch wifi false'));
    assert.equal(audit.at(-1)!.approval, 'declined');
    assert.equal((await r.run(wifiOff, 'iris-pulse')).status, 'done');
    // "once" is once
    await r.run(wifiOff, 'iris-pulse');
    assert.equal(asked.length, 3);
  });
  it('"for the session" covers that exact command only, and ends with the level', async () => {
    const { r, asked, box } = runner(1, ['session', 'deny', 'deny']);
    await r.run({ tool: 'shell.exec', command: 'ls' }, 'iris-5b');
    assert.equal((await r.run({ tool: 'shell.exec', command: 'ls' }, 'iris-5b')).status, 'done');
    assert.equal(asked.length, 1);
    assert.equal((await r.run({ tool: 'shell.exec', command: 'ls -la ~' }, 'iris-5b')).status, 'cancelled');
    box.policy = fromHelper(2);
    assert.equal((await r.run({ tool: 'shell.exec', command: 'ls' }, 'iris-5b')).status, 'cancelled');
    assert.ok(asked[0]!.includes('\n\nls'), 'the exact command is shown');
  });
  it('checks again after the question: the level may have changed', async () => {
    const t = runner(2, [], {
      confirm: async () => {
        t.box.policy = fromHelper(3);
        return 'once';
      },
    });
    assert.equal((await t.r.run(wifiOff, 'iris-pulse')).status, 'denied');
    assert.deepEqual(t.host.did, []);
  });
  it('asks nobody while locked', async () => {
    const { r, host } = runner(2, ['once'], { locked: () => true });
    assert.equal((await r.run(wifiOff, 'iris-pulse')).reason, 'locked');
    assert.deepEqual(host.did, []);
  });
  it('keeps file tools in the home folder, away from keys and from its own switches', async () => {
    const t = runner(1, Array(20).fill('once'));
    const outside = dir(`outside-${Math.random()}`);
    writeFileSync(path.join(outside, 'x'), 'x');
    symlinkSync(outside, path.join(t.home, 'way-out'));
    symlinkSync(path.join(outside, 'not-yet'), path.join(t.home, 'dangling'));
    symlinkSync(path.join(t.home, '.ssh'), path.join(t.home, 'keys'));
    const blocked = ['/etc/passwd', '../../etc/passwd', 'way-out/x', 'way-out/new', 'dangling', '.ssh/id_ed25519', 'keys/id_ed25519', '~/.ssh/authorized_keys', '.config/lithe/settings.json', '.local/share/lithe/iris/audit.jsonl', t.home];
    for (const p of blocked) {
      for (const call of [{ tool: 'file.read', path: p }, { tool: 'file.write', path: p, content: 'owned' }, { tool: 'file.delete', path: p }] as IrisToolCall[]) {
        const res = await t.r.run(call, 'iris-5b');
        assert.equal(res.status, 'denied', `${call.tool} ${p} -> ${res.status}`);
      }
    }
    assert.ok(!existsSync(path.join(outside, 'not-yet')) && !existsSync(path.join(outside, 'new')));
    assert.equal(readFileSync(path.join(t.home, '.ssh/id_ed25519'), 'utf8'), 'secret');
    // even at level 0, never its own switches or its log
    const free = runner(0);
    assert.equal((await free.r.run({ tool: 'file.write', path: '.config/lithe/settings.json', content: '{}' }, 'iris-5b')).status, 'denied');
    assert.equal((await t.r.run({ tool: 'file.delete', path: 'Documents' }, 'iris-5b')).reason, 'protected');
  });
  it('reads, writes (asking before replacing or touching start-up files) and trashes', async () => {
    const t = runner(1, ['deny', 'deny', 'once']);
    assert.equal((await t.r.run({ tool: 'file.read', path: 'Documents/notes.txt' }, 'iris-5b')).output, 'notes');
    assert.equal((await t.r.run({ tool: 'file.write', path: 'Documents/new.txt', content: 'a' }, 'iris-5b')).status, 'done');
    assert.equal(t.asked.length, 0);
    assert.equal((await t.r.run({ tool: 'file.write', path: 'Documents/notes.txt', content: 'b' }, 'iris-5b')).status, 'cancelled');
    assert.equal(readFileSync(path.join(t.home, 'Documents/notes.txt'), 'utf8'), 'notes');
    assert.equal((await t.r.run({ tool: 'file.write', path: '.bashrc', content: 'evil' }, 'iris-5b')).status, 'cancelled');
    assert.ok(!existsSync(path.join(t.home, '.bashrc')));
    assert.equal((await t.r.run({ tool: 'file.delete', path: 'Documents/new.txt' }, 'iris-5b')).status, 'done');
    assert.ok(t.host.did.includes('trash Documents/new.txt'));
    assert.ok(!JSON.stringify(t.audit).includes('evil'), 'file contents stay out of the log');
  });
  it('restarts services through the administrator flow', async () => {
    const t = runner(2, ['once']);
    assert.equal((await t.r.run({ tool: 'service.restart', service: 'bluetooth' }, 'iris-pulse')).status, 'done');
    assert.deepEqual(t.host.did, ['service bluetooth']);
  });
  it('rings its timers', async () => {
    const t = runner(2);
    assert.equal((await t.r.run({ tool: 'timer.set', seconds: 1 }, 'iris-pulse')).reply, 'Timer set for 1 s.');
    await sleep(1150);
    assert.ok(t.host.did.some((d) => d.startsWith('notify Timer')));
    await t.r.run({ tool: 'timer.set', seconds: 60 }, 'iris-pulse');
    assert.equal((await t.r.run({ tool: 'timer.cancel' }, 'iris-pulse')).reply, 'Timers and alarms cancelled.');
  });
  it('rejects malformed calls', () => {
    const bad = [null, 5, {}, { tool: 'nope' }, { tool: 'switch', target: 'root', value: true }, { tool: 'switch', target: 'wifi', value: 'yes' }, { tool: 'volume', percent: 1000, relative: false },
      { tool: 'shell.exec', command: '' }, { tool: 'shell.exec', command: 'echo a\r rm -rf ~' }, { tool: 'shell.exec', command: 'echo ‮ txt' }, { tool: 'shell.exec', command: 'x'.repeat(2001) },
      { tool: 'service.restart', service: 'sshd; reboot' }, { tool: 'settings.open', page: '../x' }, { tool: 'file.write', path: 'a' }, { tool: 'timer.set', seconds: 0 }];
    for (const b of bad) assert.equal(validCall(b), null, JSON.stringify(b));
  });
});

describe('the activity log', () => {
  it('shows when a line was changed or removed', () => {
    const file = path.join(dir('audit'), 'audit.jsonl');
    const log = new AuditLedger(file);
    for (const n of [1, 2, 3]) log.add({ engine: 'iris-pulse', action: 'switch', target: `t${n}`, approval: 'not-needed', result: 'done', level: 2 });
    new AuditLedger(file).add({ engine: 'user', action: 'model.switch', target: 'iris-1b', approval: 'not-needed', result: 'done', level: 2 });
    const read = log.read();
    assert.equal(read.intact, true);
    assert.deepEqual(read.entries.map((e) => e.target), ['iris-1b', 't3', 't2', 't1']);
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    writeFileSync(file, `${lines.join('\n').replace('"t2"', '"xx"')}\n`);
    assert.equal(log.read().intact, false);
    writeFileSync(file, `${[lines[0], lines[2], lines[3]].join('\n')}\n`);
    assert.equal(log.read().intact, false);
  });
});

// ------------------------------------------------------------------ downloads

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('downloads', () => {
  const payload = randomBytes(400_000);
  const ranges: string[] = [];
  let stall = false;
  const server = http.createServer((req, res) => {
    const start = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    ranges.push(req.headers.range ?? '');
    res.writeHead(start ? 206 : 200, { 'content-length': payload.length - start, ...(start ? { 'content-range': `bytes ${start}-${payload.length - 1}/${payload.length}` } : {}) });
    if (stall) res.write(payload.subarray(start, start + 100_000));
    else res.end(payload.subarray(start));
  });
  const listening = new Promise<string>((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}/m`)));
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  const opts = async (name: string, extra: Partial<DownloadOptions> = {}): Promise<DownloadOptions> => ({ url: await listening, dest: path.join(dir('dl'), name), size: payload.length, sha256: sha(payload), allowHttp: true, ...extra });

  it('pauses, resumes with a Range request, and verifies', async () => {
    const abort = new AbortController();
    const o = await opts('a.gguf', { signal: abort.signal, onProgress: (n) => n >= 100_000 && abort.abort() });
    stall = true;
    assert.equal(await download(o), 'aborted');
    assert.ok(existsSync(`${o.dest}.part`) && !existsSync(o.dest));
    stall = false;
    ranges.length = 0;
    assert.equal(await download({ ...o, signal: undefined, onProgress: undefined }), 'done');
    assert.deepEqual(ranges, ['bytes=100000-']);
    assert.equal(sha(readFileSync(o.dest)), sha(payload));
    assert.ok(!existsSync(`${o.dest}.part`));
  });
  it('throws away a file with the wrong checksum', async () => {
    const o = await opts('b.gguf', { sha256: '0'.repeat(64) });
    await assert.rejects(download(o), (e: DownloadError) => e.kind === 'checksum');
    assert.ok(!existsSync(o.dest) && !existsSync(`${o.dest}.part`));
  });
  it('refuses plain http outside tests', async () => {
    await assert.rejects(download(await opts('c.gguf', { allowHttp: false })), (e: DownloadError) => e.kind === 'network');
  });
  it('unpacks the runtime', async () => {
    const root = dir('rt-root');
    const src = dir('rt-src');
    mkdirSync(path.join(src, 'llama-b12833'));
    writeFileSync(path.join(src, 'llama-b12833/llama-server'), '#!/bin/sh\n', { mode: 0o755 });
    execFileSync('tar', ['-czf', path.join(src, 'r.tar.gz'), '-C', src, 'llama-b12833']);
    assert.equal(findRuntime([root]), null);
    assert.equal(await extractRuntime(path.join(src, 'r.tar.gz'), root), true);
    assert.equal(findRuntime([root]), path.join(root, 'runtime/llama-b12833/llama-server'));
    writeFileSync(path.join(src, 'bad.tar.gz'), 'not a tar');
    assert.equal(await extractRuntime(path.join(src, 'bad.tar.gz'), dir('rt-bad')), false);
  });
});

// ------------------------------------------------------------------ the router, with real processes

const LOG = path.join(TMP, 'llama.log');
interface LlamaNote {
  what: 'start' | 'stop' | 'request';
  alias: string;
  pid: number;
  args?: string[];
  keyInArgs?: boolean;
  preload?: string | null;
  model?: string;
  max_tokens?: number;
  path?: string;
}
const notes = (): LlamaNote[] => (existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LlamaNote) : []);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const living = () => notes().filter((n) => n.what === 'start' && alive(n.pid)).map((n) => n.alias).sort();

const backend = llamaBackend({
  command: () => [process.execPath, path.join(REPO, 'scripts/iris-tests/fake-llama-server.mjs')],
  env: () => ({ ...process.env, FAKE_LLAMA_LOG: LOG, LD_PRELOAD: '/nowhere/gtk3-nocsd.so' }),
  pidFile: path.join(TMP, 'pids'),
  loadTimeoutMs: 8000,
});

function routerWith(options: { split?: boolean; gpu?: boolean; installed?: IrisTierId[] } = {}) {
  rmSync(LOG, { force: true });
  const models = dir(`models-${Math.random()}`);
  const box = { installed: options.installed ?? [...IRIS_TIER_IDS], selected: 'iris-5b' as IrisTierId | '' };
  for (const id of IRIS_TIER_IDS) writeFileSync(path.join(models, id), 'model');
  const router = new IrisRouter({
    port: 0,
    backend,
    modelPath: (t) => (box.installed.includes(t) ? path.join(models, t) : null),
    installed: () => box.installed,
    selected: () => box.selected,
    split: () => options.split ?? false,
    gpu: () => options.gpu ?? true,
    context: () => 8192,
    idleMs: () => 0,
  });
  return { router, box, models };
}

function request(port: number, url: string, body?: object, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: url, method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer lithe-local', ...headers } },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode!, body: text }));
      }
    );
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
const chat = (port: number, model: string, extra: object = {}) => request(port, '/v1/chat/completions', { model, messages: [], ...extra });

describe('the local router', () => {
  it('serves inference only, to programs on this computer that know the key', async () => {
    const { router } = routerWith();
    await router.listen();
    const p = router.port;
    assert.equal((await request(p, '/health')).status, 200);
    assert.equal((await request(p, '/v1/models', undefined, { authorization: '' })).status, 401);
    assert.equal((await request(p, '/v1/models', undefined, { origin: 'https://example.com' })).status, 403);
    assert.equal((await request(p, '/v1/models', undefined, { host: `evil.example:${p}` })).status, 403);
    const ids = (JSON.parse((await request(p, '/v1/models')).body) as { data: { id: string }[] }).data.map((m) => m.id);
    assert.deepEqual(ids, ['iris-active', ...IRIS_TIER_IDS]);
    for (const url of ['/v1/tools', '/iris/execute-tool', '/slots', '/props']) assert.equal((await request(p, url, {})).status, 404, url);
    assert.equal((await chat(p, 'gpt-4')).status, 404);
    assert.deepEqual(living(), [], 'nothing was loaded for any of that');
    await router.close();
  });
  it('follows iris-active, keeps one model, and unloads the heavy one on a downgrade', async () => {
    const { router, box } = routerWith();
    await router.listen();
    const p = router.port;
    box.selected = 'iris-13b';
    await router.prewarm('iris-13b');
    assert.equal(notes().find((n) => n.what === 'request')!.max_tokens, 1, 'pre-warm is one token');
    assert.deepEqual(living(), ['iris-13b']);
    assert.deepEqual(JSON.parse((await chat(p, 'iris-active')).body), { model: 'iris-13b', asked: 'iris-13b' });
    box.selected = 'iris-1b';
    await router.prewarm('iris-1b');
    assert.deepEqual(living(), ['iris-1b']);
    assert.deepEqual(router.loaded(), ['iris-1b']);
    const first = notes().find((n) => n.what === 'start')!;
    assert.equal(first.keyInArgs, false, 'the private key stays off the command line');
    assert.equal(first.preload, null);
    assert.ok(first.args!.includes('127.0.0.1'));
    assert.equal((await chat(p, 'iris-1b', { stream: true })).body, 'data: one\n\ndata: [DONE]\n\n');
    await router.close();
    await until('every model to end', () => living().length === 0);
  });
  it('lets an answer finish before another request takes its model away', async () => {
    const { router } = routerWith();
    await router.listen();
    await router.prewarm('iris-13b');
    const slow = chat(router.port, 'iris-13b', { slow: true });
    await sleep(150);
    const other = chat(router.port, 'iris-5b');
    assert.equal((await slow).status, 200);
    assert.equal((await other).status, 200);
    assert.deepEqual(living(), ['iris-5b']);
    await router.close();
  });
  it('unloading frees the model but keeps serving; a message loads it again; a graceful unload lets an answer finish', async () => {
    const { router } = routerWith();
    await router.listen();
    await router.prewarm('iris-13b');
    assert.deepEqual(living(), ['iris-13b']);
    await router.unloadAll();
    assert.deepEqual(living(), [], 'the process ended: its memory is free');
    assert.deepEqual(router.loaded(), []);
    assert.equal(router.listening, true, 'the lightweight server stays up');
    await sleep(400);
    assert.deepEqual(living(), [], 'nothing brings it back by itself');
    assert.equal((await chat(router.port, 'iris-13b')).status, 200);
    assert.deepEqual(living(), ['iris-13b'], 'a message loads it again');
    const slow = chat(router.port, 'iris-13b', { slow: true });
    await sleep(150);
    await router.unloadAll(true);
    assert.equal((await slow).status, 200, 'the answer in progress was not cut off');
    assert.deepEqual(living(), []);
    await router.close();
  });
  it('split residency keeps Iris Spark in main memory beside a big tier', async () => {
    const { router } = routerWith({ split: true });
    await router.listen();
    await chat(router.port, 'iris-1b');
    await chat(router.port, 'iris-13b');
    await chat(router.port, 'iris-1b');
    assert.deepEqual(living(), ['iris-13b', 'iris-1b']);
    const args = (id: string) => notes().find((n) => n.what === 'start' && n.alias === id)!.args!.join(' ');
    assert.match(args('iris-1b'), /--n-gpu-layers 0 --device none/);
    assert.match(args('iris-13b'), /--n-gpu-layers -1/);
    await router.vramFlush();
    assert.deepEqual(living(), ['iris-1b']);
    assert.equal((await chat(router.port, 'iris-1b')).status, 200);
    assert.equal((await chat(router.port, 'iris-13b')).status, 503);
    await router.close();
  });
  it('Gaming Mode empties the graphics card and brings the model back', async () => {
    const { router } = routerWith();
    await router.listen();
    await router.prewarm('iris-5b');
    await router.vramFlush();
    assert.deepEqual(living(), []);
    assert.equal((await chat(router.port, 'iris-5b')).status, 503);
    await router.vramRestore();
    assert.deepEqual(living(), ['iris-5b']);
    await router.close();
  });
  it('a game starting while a model loads leaves nothing on the card', async () => {
    process.env.FAKE_LLAMA_LOAD_MS = '700';
    const { router } = routerWith();
    await router.listen();
    const loading = router.prewarm('iris-13b').catch(() => undefined);
    const queued = chat(router.port, 'iris-5b');
    await sleep(200);
    await router.vramFlush();
    await loading;
    await queued;
    await sleep(900);
    assert.deepEqual(living(), []);
    delete process.env.FAKE_LLAMA_LOAD_MS;
    await router.close();
  });
  it('reports a model that cannot start, and a port that is taken', async () => {
    const { router, models } = routerWith();
    writeFileSync(path.join(models, 'iris-1b'), 'broken');
    await router.listen();
    assert.equal((await chat(router.port, 'iris-1b')).status, 502);
    assert.equal((await chat(router.port, 'iris-5b')).status, 200);
    const second = new IrisRouter({ port: router.port, backend, modelPath: () => null, installed: () => [], selected: () => '', split: () => false, gpu: () => false, context: () => 1, idleMs: () => 0 });
    assert.equal(await second.listen(), false);
    await router.close();
  });
  it('keeps layers off the card without one', () => {
    assert.ok(llamaArgs({ tier: 'iris-1b', modelPath: 'm', context: 4096, gpu: false }, 1).join(' ').includes('--device none'));
  });
});

// ------------------------------------------------------------------ the whole service

function coreWith(level: number, options: { edition?: 'light' | 'pro'; llm?: boolean; backend?: Backend } = {}) {
  const home = dir(`core-${Math.random()}`);
  const settings: IrisSettings = { ...settingsDefaults().iris, llm: options.llm ?? true };
  const box = { level, settings, states: [] as IrisState[], hold: false, custom: null as string | null, answer: 'deny' as 'once' | 'session' | 'deny', asked: [] as string[] };
  const store = new ModelStore(null, path.join(home, 'iris'), true);
  const unloads: string[] = [];
  const voiceStore = new VoiceStore(store);
  const fetched: string[] = [];
  const unpacked: string[] = [];
  let whisper = false;
  const fakes = fakeHost(home);
  const core = new IrisCore({
    host: fakes,
    voiceStore,
    voiceRuntime: { installed: () => whisper, extract: async () => ((whisper = true), unpacked.push('whisper'), true) },
    home,
    lang: () => 'en',
    locked: () => false,
    confirm: async (q) => (box.asked.push(q.message), box.answer),
    settings: () => box.settings,
    updateSettings: (patch) => {
      // like the real settings: groups merge
      box.settings = { ...box.settings, ...patch, voice: { ...box.settings.voice, ...patch.voice } };
      queueMicrotask(() => void core.reconcile());
    },
    loadPolicy: () => loadPolicy(readFileSync(path.join(process.env.IRIS_POLICIES!, `${box.level}.json`), 'utf8'), box.level, box.custom),
    edition: () => options.edition ?? null,
    hardware: () => ({ ram: 16 * 1024 ** 3, vram: 8 * 1024 ** 3, gpu: 'test' }),
    ledger: new AuditLedger(path.join(home, 'audit.jsonl')),
    store,
    backend: options.backend ?? (async (spec) => ({ url: 'http://127.0.0.1:9', apiKey: '', ready: Promise.resolve(), onExit: () => undefined, stop: async () => void unloads.push(spec.tier) })),
    port: 0,
    runtime: { installed: () => true, extract: async () => true },
    fetch: async (o) => {
      fetched.push(o.url);
      for (let i = 1; i <= 5; i += 1) {
        await sleep(20);
        while (box.hold && !o.signal?.aborted) await sleep(10);
        if (o.signal?.aborted) return 'aborted';
        o.onProgress?.((o.size / 5) * i);
      }
      return 'done';
    },
    registry: () => [app('lithe:terminal', 'Terminal', 'terminal')],
    freeSpace: () => 100 * 1024 ** 3,
    onState: (s) => box.states.push(s),
  });
  return { core, box, store, unloads, voiceStore, fetched, unpacked, home, fakes };
}

describe('the Iris service', () => {
  it('Pulse runs commands, escalates the rest, and wakes no model', async () => {
    const t = coreWith(2, { llm: false });
    await t.core.reconcile();
    const r = await t.core.routeFast('open terminal');
    assert.equal(r.status, 'done');
    assert.equal(r.reply, 'Opened Terminal.');
    assert.ok(r.routeMs < 5);
    const q = await t.core.routeFast('why is the sky blue');
    assert.equal(q.status, 'escalate');
    assert.equal(q.escalateTo, null);
    assert.match(q.reply, /Install Iris AI/);
    assert.equal((await t.core.routeFast('turn on wifi', true)).status, 'matched');
    assert.deepEqual(t.core.router.loaded(), []);
    t.box.settings.pulse = false;
    assert.equal((await t.core.routeFast('open terminal')).status, 'disabled');
    assert.equal((await t.core.executeTool({ tool: 'math', expression: '1+1' })).status, 'disabled');
    await t.core.stop();
  });
  it('downloads, selects, deletes back to Pulse only', async () => {
    const t = coreWith(2);
    await t.core.reconcile();
    assert.deepEqual(await t.core.switchModel('iris-5b'), { ok: false, error: 'not-installed' });
    assert.deepEqual(await t.core.downloadTier('iris-5b', 'start'), { ok: true });
    assert.deepEqual(await t.core.downloadTier('iris-1b', 'start'), { ok: false, error: 'busy' });
    await t.core.idle();
    await t.core.reconcile();
    assert.equal(t.core.selected(), 'iris-5b');
    assert.equal(t.core.state().download, null);
    assert.equal(t.core.models().models.find((m) => m.id === 'iris-5b')!.recommended, true);
    assert.equal((await t.core.routeFast('write a haiku')).escalateTo, 'iris-5b');
    await t.core.downloadTier('iris-1b', 'start');
    await t.core.idle();
    assert.deepEqual(await t.core.switchModel('iris-1b'), { ok: true });
    await until('the new choice to load', () => t.core.router.loaded().includes('iris-1b'));
    await t.core.vramHandoff('enter');
    assert.equal(t.core.state().llm.suspended, true);
    assert.equal((await t.core.routeFast('open terminal')).status, 'done', 'Pulse keeps working in a game');
    await t.core.vramHandoff('exit');
    assert.equal(t.core.state().llm.suspended, false);
    await t.core.deleteTier('iris-1b');
    await t.core.deleteTier('iris-5b');
    assert.equal(t.core.selected(), '');
    assert.equal(t.box.settings.model, '');
    assert.equal((await t.core.routeFast('open terminal')).status, 'done');
    await t.core.stop();
  });
  it('pauses and resumes', async () => {
    const t = coreWith(1);
    t.box.hold = true;
    await t.core.downloadTier('iris-1b', 'start');
    await t.core.downloadTier('iris-1b', 'pause');
    assert.equal(t.core.state().download!.phase, 'paused');
    assert.deepEqual(t.store.installed(), []);
    t.box.hold = false;
    await t.core.downloadTier('iris-1b', 'start');
    await t.core.idle();
    assert.deepEqual(t.store.installed(), ['iris-1b']);
    await t.core.stop();
  });
  it('level 3 downloads verified models; level 4 refuses and fetches nothing; raising the level stops a running one', async () => {
    const three = coreWith(3);
    for (const id of ['iris-1b', 'whisper-tiny'] as const) {
      assert.deepEqual(await three.core.downloadTier(id, 'start'), { ok: true }, id);
      await three.core.idle();
    }
    assert.deepEqual(three.store.installed(), ['iris-1b']);
    assert.deepEqual(three.voiceStore.installed(), ['whisper-tiny']);
    await three.core.stop();
    const four = coreWith(4);
    for (const id of ['iris-1b', 'whisper-tiny', 'whisper-base'] as const) {
      assert.deepEqual(await four.core.downloadTier(id, 'start'), { ok: false, error: 'blocked' }, id);
    }
    await four.core.idle();
    assert.deepEqual(four.fetched, [], 'nothing left the computer');
    await four.core.stop();
    const t = coreWith(2);
    t.box.hold = true;
    await t.core.downloadTier('iris-1b', 'start');
    t.box.level = 4;
    await t.core.reconcile();
    assert.equal(t.core.state().download!.phase, 'failed');
    assert.equal(t.core.state().download!.error, 'blocked');
    await t.core.stop();
  });
  it('level 5 turns everything off, and lowering it brings it back', async () => {
    const t = coreWith(2);
    await t.core.downloadTier('iris-1b', 'start');
    await t.core.idle();
    await t.core.reconcile();
    await t.core.switchModel('iris-1b');
    await until('the model to load', () => t.core.router.loaded().length === 1);
    t.box.level = 5;
    await t.core.reconcile();
    assert.equal(t.core.router.listening, false);
    assert.deepEqual(t.core.router.loaded(), []);
    assert.ok(t.unloads.includes('iris-1b'));
    assert.equal((await t.core.routeFast('open terminal')).status, 'disabled');
    assert.equal((await t.core.routeFast('what is 1+1')).status, 'disabled');
    assert.equal((await t.core.executeTool({ tool: 'security.status' })).status, 'disabled');
    assert.deepEqual(await t.core.switchModel('iris-1b'), { ok: false, error: 'disabled' });
    assert.deepEqual(await t.core.downloadTier('iris-5b', 'start'), { ok: false, error: 'disabled' });
    assert.equal(t.core.continueConfig(false).ok, false);
    assert.equal(t.core.state().pulse.active, false);
    t.box.level = 2;
    await t.core.reconcile();
    assert.equal(t.core.router.listening, true);
    await t.core.stop();
  });
  it('LitheOS Light has Pulse and no local models', async () => {
    const t = coreWith(2, { edition: 'light' });
    await t.core.reconcile();
    assert.equal(t.core.router.listening, false);
    assert.deepEqual(await t.core.downloadTier('iris-1b', 'start'), { ok: false, error: 'disabled' });
    assert.equal((await t.core.executeTool({ tool: 'math', expression: '1+1' }, 'iris-1b')).status, 'disabled');
    assert.equal((await t.core.routeFast('open terminal')).status, 'done');
    await t.core.stop();
  });
});

// ------------------------------------------------------------------ editors and texts

describe('speech models', () => {
  it('fetches whisper.cpp with the first one, verifies, deletes', async () => {
    const t = coreWith(2);
    await t.core.downloadTier('whisper-tiny', 'start');
    await t.core.idle();
    assert.deepEqual(t.unpacked, ['whisper']);
    assert.deepEqual(t.fetched, [IRIS_WHISPER.url, IRIS_VOICE_MODELS[0]!.url]);
    assert.equal(t.core.state().voiceModels.find((m) => m.id === 'whisper-tiny')!.installed, true);
    assert.equal(t.core.selected(), '', 'a speech model is not a language model');
    await t.core.downloadTier('whisper-base', 'start');
    await t.core.idle();
    assert.equal(t.fetched.length, 3, 'the program only once');
    assert.equal(t.voiceStore.pick('')!.id, 'whisper-base');
    assert.equal(t.voiceStore.pick('whisper-tiny')!.id, 'whisper-tiny');
    assert.deepEqual(await t.core.deleteTier('whisper-base'), { ok: true });
    assert.deepEqual(t.voiceStore.installed(), ['whisper-tiny']);
    await t.core.stop();
  });
  it('pins every download', () => {
    for (const m of IRIS_VOICE_MODELS) {
      assert.match(m.url, /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[0-9a-f]{40}\/ggml-\w+\.bin$/);
      assert.match(m.sha256, /^[0-9a-f]{64}$/);
    }
    assert.match(IRIS_WHISPER.url, /^https:\/\/github\.com\/ggml-org\/whisper\.cpp\/releases\/download\/b\d+\//);
    assert.match(IRIS_WHISPER.sha256, /^[0-9a-f]{64}$/);
  });
  it('unpacks whisper.cpp’s archive layout', async () => {
    const root = dir('wh-root');
    const src = dir('wh-src');
    mkdirSync(path.join(src, IRIS_WHISPER.folder));
    writeFileSync(path.join(src, IRIS_WHISPER.folder, 'whisper-cli'), '#!/bin/sh\n', { mode: 0o755 });
    execFileSync('tar', ['-czf', path.join(src, 'w.tar.gz'), '-C', src, IRIS_WHISPER.folder]);
    assert.equal(await extractWhisper(path.join(src, 'w.tar.gz'), root), true);
    assert.equal(findWhisper([root]), path.join(root, `runtime/whisper-${IRIS_WHISPER.version}/whisper-cli`));
  });
});

// ------------------------------------------------------------------ the voice wake call

const tone = (seconds: number, amplitude = 8000) => Int16Array.from({ length: Math.round(16000 * seconds) }, (_, i) => Math.round(Math.sin(i / 3) * amplitude));
const silence = (seconds: number) => Int16Array.from({ length: Math.round(16000 * seconds) }, (_, i) => (i % 7) - 3);

describe('the wake phrase', () => {
  it('is found at the start, forgiving a letter, and gives the command', () => {
    const cases: [string, string, string | null][] = [
      ['Hey Iris', 'Hey Iris, turn on dark mode.', 'turn on dark mode.'],
      ['Hey Iris', 'hey iris', ''],
      ['Hey Iris', 'Hey, Irish. Open terminal', 'Open terminal'],
      ['Hey Iris', 'Heyiris volume 40', 'volume 40'],
      ['Oye Iris', 'Oye, Iris, abre el terminal', 'abre el terminal'],
      ['Ei Iris', 'Ei Iris, apuja el volum', 'apuja el volum'],
      ['Okay computer', 'okay computer what time is it', 'what time is it'],
      ['Hey Iris', 'So I said hey Iris to them', null],
      ['Hey Iris', 'Hey Chris, open the door', null],
      ['Hey Iris', 'hey', null],
      ['Hey Iris', 'turn on dark mode', null],
      ['Ei Iris', '', null],
    ];
    for (const [phrase, heard, command] of cases) assert.equal(matchWake(heard, phrase)?.command ?? null, command, `${phrase} / ${heard}`);
  });
  it('defaults by language, is off by default, and refuses phrases that would wake by accident', () => {
    assert.deepEqual([wakePhrase('', 'en'), wakePhrase('', 'es'), wakePhrase('', 'ca')], ['Hey Iris', 'Oye Iris', 'Ei Iris']);
    assert.equal(wakePhrase('Computer', 'es'), 'Computer');
    for (const bad of ['a', 'hey', '....', 'x'.repeat(41), 'rm -rf /;']) assert.equal(validWakePhrase(bad), false, bad);
    assert.deepEqual(settingsDefaults().iris.voice, { wake: false, phrase: '', replies: false, model: '' });
  });
  it('ignores what whisper writes for noises', () => {
    for (const noise of ['[BLANK_AUDIO]', '(music playing)', ' *coughs* ', '...', '♪']) assert.equal(cleanTranscript(noise), '', noise);
    assert.equal(cleanTranscript(' [noise] Hey Iris. '), 'Hey Iris.');
  });
  it('cuts speech from silence', () => {
    const got: number[] = [];
    const d = new VoiceDetector((s) => got.push(s.length / 16000));
    for (const part of [silence(1), tone(1.2), silence(1), tone(0.06), silence(1)]) for (let i = 0; i < part.length; i += 700) d.feed(part.slice(i, i + 700));
    assert.equal(got.length, 1, 'one utterance; the click is not one');
    assert.ok(got[0]! > 1.2 && got[0]! < 2.6, `${got[0]} s`);
  });
  it('writes a WAV whisper can read', () => {
    const wav = toWav(tone(0.5));
    assert.equal(wav.toString('ascii', 0, 4) + wav.toString('ascii', 8, 12), 'RIFFWAVE');
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.length, 44 + 16000);
  });
});

/** A controller with a scripted microphone and speech to text. */
function listening(extra: Partial<VoiceDeps> = {}) {
  const box = { settings: { wake: true, phrase: '', replies: false, model: '' as const }, allowed: true, usable: true, locked: false, answers: [] as string[] };
  const seen = { commands: [] as string[], said: [] as string[], log: [] as string[], wakes: 0, chimes: 0, opened: 0, closed: 0 };
  let feed: ((s: Int16Array) => void) | null = null;
  let die: ((why: string) => void) | null = null;
  const voice = new VoiceController({
    lang: () => 'en',
    settings: () => box.settings,
    usable: () => box.usable,
    wakeAllowed: () => box.allowed,
    locked: () => box.locked,
    mic: {
      available: () => true,
      open: (onData, onFail) => {
        seen.opened += 1;
        feed = onData;
        die = onFail;
        return () => {
          seen.closed += 1;
          feed = null;
        };
      },
    },
    stt: { hasRuntime: () => true, model: () => ({ id: 'whisper-tiny', path: 'm' }), transcribe: async () => box.answers.shift() ?? '' },
    tts: { name: () => 'espeak-ng', speak: async (text) => void seen.said.push(text) },
    chime: () => (seen.chimes += 1),
    onWake: () => (seen.wakes += 1),
    onCommand: async (text) => (seen.commands.push(text), { text: 'Done.', waiting: false }),
    approvalText: () => 'approve please',
    log: (action) => seen.log.push(action),
    onState: () => undefined,
    awaitMs: 200,
    retryMs: [20],
    ...extra,
  });
  const speak = async (words: string) => {
    box.answers.push(words);
    for (const part of [silence(0.5), tone(1), silence(1)]) feed?.(part);
    await sleep(15);
  };
  return { voice, box, seen, speak, kill: (why: string) => die?.(why), open: () => !!feed };
}

describe('listening', () => {
  it('opens the microphone only when the switch, the level and the screen allow', () => {
    const t = listening();
    t.box.settings.wake = false;
    t.voice.reconcile();
    assert.equal(t.open(), false);
    assert.equal(t.voice.state().status, 'off');
    t.box.settings.wake = true;
    t.voice.reconcile();
    assert.equal(t.voice.state().status, 'listening');
    for (const [key, value, status] of [['allowed', false, 'blocked'], ['usable', false, 'blocked'], ['locked', true, 'locked']] as const) {
      const before = t.box[key];
      t.box[key] = value;
      t.voice.reconcile();
      assert.equal(t.open(), false, `${key} closes it`);
      assert.equal(t.voice.state().status, status);
      assert.equal(t.voice.state().micOpen, false);
      t.box[key] = before;
      t.voice.reconcile();
      assert.equal(t.open(), true);
    }
    t.voice.dispose();
    assert.equal(t.open(), false);
  });
  it('acts only on what starts with the phrase, and keeps nothing else', async () => {
    const t = listening();
    t.voice.reconcile();
    await t.speak('so what should we cook tonight');
    assert.deepEqual([t.seen.commands, t.seen.log, t.seen.wakes], [[], [], 0]);
    await t.speak('Hey Iris, dark mode');
    assert.deepEqual(t.seen.commands, ['dark mode']);
    assert.deepEqual(t.seen.log, ['voice.wake']);
    assert.equal(t.seen.chimes, 1);
    assert.deepEqual(t.seen.said, [], 'spoken replies are off by default');
    t.box.settings.replies = true;
    await t.speak('Hey Iris.');
    assert.equal(t.voice.state().status, 'awaiting');
    await t.speak('volume forty');
    assert.deepEqual(t.seen.commands, ['dark mode', 'volume forty']);
    assert.deepEqual(t.seen.said, ['Done.']);
    await t.speak('Hey Iris');
    await sleep(260);
    await t.speak('too late');
    assert.equal(t.seen.commands.length, 2, 'the wait for a command ends');
    t.voice.dispose();
  });
  it('drops what was heard if listening stops being allowed meanwhile', async () => {
    let release!: (text: string) => void;
    const t = listening({ stt: { hasRuntime: () => true, model: () => ({ id: 'whisper-tiny', path: 'm' }), transcribe: () => new Promise((r) => (release = r)) } });
    t.voice.reconcile();
    await t.speak('x');
    t.box.locked = true;
    t.voice.reconcile();
    release('Hey Iris, open terminal');
    await sleep(20);
    assert.deepEqual(t.seen.commands, []);
    t.voice.dispose();
  });
  it('records while talking, wake call or not, and closes the microphone after', async () => {
    const t = listening();
    t.box.settings.wake = false;
    t.voice.reconcile();
    assert.deepEqual(t.voice.startTalking(), { ok: true, text: '' });
    assert.equal(t.voice.state().status, 'recording');
    await t.speak('write a poem');
    assert.deepEqual(await t.voice.stopTalking(), { ok: true, text: 'write a poem' });
    assert.equal(t.open(), false);
    assert.deepEqual(t.seen.commands, [], 'it only fills in the message box');
    t.box.usable = false;
    assert.deepEqual(t.voice.startTalking(), { ok: false, error: 'disabled' });
    t.voice.dispose();
  });
  it('tries a failing microphone again, then gives up and says so', async () => {
    const t = listening();
    t.voice.reconcile();
    t.kill('no source');
    await sleep(60);
    assert.equal(t.seen.opened, 2);
    t.kill('no source');
    await sleep(60);
    t.voice.reconcile();
    assert.equal(t.seen.opened, 2);
    assert.equal(t.voice.state().status, 'no-mic');
    assert.equal(t.voice.state().error, 'no source');
    t.voice.dispose();
  });
  it('turns the wake call off at levels 4 and 5, and it stays off afterwards', async () => {
    for (const level of [4, 5]) {
      const t = coreWith(2);
      t.box.settings.voice = { ...t.box.settings.voice, wake: true };
      await t.core.reconcile();
      assert.equal(t.core.wakeAllowed, true);
      t.box.level = level;
      await t.core.reconcile();
      assert.equal(t.core.wakeAllowed, false);
      assert.equal(t.box.settings.voice.wake, false, `level ${level}`);
      t.box.level = 2;
      await t.core.reconcile();
      assert.equal(t.box.settings.voice.wake, false, 'not switched back on by itself');
      await t.core.stop();
    }
    for (const level of [0, 1, 2, 3]) assert.equal(fromHelper(level).allowVoiceWake, true, `${level}`);
    const old = '{"securityLevel":2,"enabled":true,"allowNetworkAccess":true,"allowedToolCategories":[],"requireUserConfirmation":[]}';
    assert.equal(parsePolicy(old)!.allowVoiceWake, false, 'a policy without the line does not allow listening');
    const forged = '{"securityLevel":4,"enabled":true,"allowNetworkAccess":true,"allowedToolCategories":["*"],"requireUserConfirmation":[],"allowVoiceWake":true}';
    assert.deepEqual([parsePolicy(forged)!.allowVoiceWake, parsePolicy(forged)!.allowNetworkAccess], [false, false]);
  });
});

/** The real recorder, speech-to-text and speaking code, with stand-in programs. */
describe('the voice programs', () => {
  const log = path.join(TMP, 'voice-tools.log');
  const fake = (name: string) => () => [process.execPath, path.join(REPO, 'scripts/iris-tests/fake-voice-tool.mjs'), name];
  const env = () => ({ ...process.env, FAKE_VOICE_LOG: log, LD_PRELOAD: '/nowhere/x.so' });
  const runs = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { name: string; args: string[]; wav?: object; stdin?: string; preload: string | null });
  it('reads raw sound from the recorder until told to stop', async () => {
    let samples = 0;
    let failed = '';
    const close = commandMic(fake('parec'), env).open((s) => (samples += s.length), (why) => (failed = why));
    await until('sound', () => samples >= 3200);
    close();
    await sleep(100);
    assert.equal(failed, '', 'closing it is not a failure');
  });
  it('hands whisper a private 16 kHz file and removes it', async () => {
    rmSync(log, { force: true });
    const tmp = dir('stt');
    const stt = whisperTranscribe(fake('whisper'), env, tmp);
    assert.equal(await stt(tone(1), 'ca', '/models/ggml-tiny.bin', new AbortController().signal), 'Hey Iris, dark mode.');
    const run = runs()[0]!;
    assert.deepEqual(run.args.filter((a) => !a.endsWith('.wav')), ['-m', '/models/ggml-tiny.bin', '-f', '-l', 'ca', '-nt', '-np']);
    assert.deepEqual(run.wav, { bytes: 44 + 32000, mode: 0o600, rate: 16000 });
    assert.equal(run.preload, null);
    assert.deepEqual(readdirSync(tmp), [], 'the recording is gone');
    await assert.rejects(stt(tone(1), 'en', 'broken', new AbortController().signal));
    assert.deepEqual(readdirSync(tmp), []);
  });
  it('speaks with the text on stdin, and Piper needs a voice', async () => {
    rmSync(log, { force: true });
    const script = path.join(dir('tts'), 'espeak-ng');
    writeFileSync(script, `#!/bin/sh\nexec "${process.execPath}" "${path.join(REPO, 'scripts/iris-tests/fake-voice-tool.mjs')}" espeak "$@"\n`, { mode: 0o755 });
    const tts = commandTts({ env, espeak: () => script, piper: () => null, voiceDirs: () => [], player: () => null });
    assert.equal(tts.name('es'), 'espeak-ng');
    await tts.speak('-h; rm -rf ~', 'es', new AbortController().signal);
    assert.deepEqual(runs()[0]!.args, ['-v', 'es', '-s', '165', '--stdin']);
    assert.equal(runs()[0]!.stdin, '-h; rm -rf ~');
    assert.equal(commandTts({ env, espeak: () => script, piper: () => '/x/piper-tts', voiceDirs: () => [dir('novoice')], player: () => '/usr/bin/pacat' }).name('ca'), 'espeak-ng');
  });
});

// ------------------------------------------------------------------ the chat

async function chatWith(level: number, options: { installed?: IrisTierId[]; llm?: boolean } = {}) {
  const t = coreWith(level, { llm: options.llm ?? true, backend: fakeBackend(30) });
  const installed = options.installed ?? (['iris-1b', 'iris-5b'] as IrisTierId[]);
  for (const id of installed) t.store.record(id);
  t.box.settings.model = installed.at(-1) ?? '';
  // as a user who switched every permission on: the level is then the only limit
  t.box.settings.perms = { ...ALL };
  await t.core.reconcile();
  const file = path.join(t.home, 'chats.json');
  const deps = { core: t.core, file, home: t.home, lang: () => 'en' as const, settings: () => t.box.settings, onChat: () => undefined, onQuick: () => undefined };
  const chat = new IrisChat(deps);
  const last = () => chat.state().current!.messages.at(-1)!;
  const pendingCard = async () => {
    const find = () => chat.state().current?.messages.at(-1)?.cards?.find((c) => c.state === 'pending');
    await until('a card', () => !!find());
    return find()!;
  };
  const did = () => t.fakes.did;
  const end = async () => {
    chat.dispose();
    await t.core.stop();
  };
  // whatever a failed test leaves open would keep the whole run from ending
  openChats.push(end);
  return { ...t, chat, last, pendingCard, did, file, deps, end };
}
const openChats: (() => Promise<void>)[] = [];

describe('conversations', () => {
  after(() => Promise.all(openChats.splice(0).map((end) => end())));
  it('lets Pulse answer first, waking no model', async () => {
    const c = await chatWith(2, { installed: [] });
    assert.deepEqual(await c.chat.send('open terminal'), { text: 'Opened Terminal.', waiting: false });
    assert.equal(c.last().engine, 'iris-pulse');
    assert.equal(c.last().cards, undefined);
    assert.deepEqual(c.core.router.loaded(), []);
    await c.chat.send('why is the sky blue');
    assert.equal(c.last().error, 'no-model');
    await c.end();
  });
  it('streams a model’s answer through the router', async () => {
    const c = await chatWith(2);
    const answer = await c.chat.send('tell me a story');
    assert.match(answer.text, /^\(test mode\) iris-5b: this is a pretend answer/);
    assert.equal(c.last().status, 'done');
    assert.equal(c.chat.state().tokensPerSecond, 42);
    await c.end();
  });
  it('asks the smallest model from the quick search, and carries it into IrisAI', async () => {
    const c = await chatWith(2);
    await c.chat.send('tell me a story', { quick: true, source: 'spotlight' });
    assert.equal(c.chat.quickState().conversation!.messages.at(-1)!.engine, 'iris-1b');
    assert.equal(c.chat.state().list.length, 0, 'not kept unless asked');
    assert.equal(c.chat.promote(), true);
    assert.equal(c.chat.quickState().conversation, null);
    assert.equal(c.chat.state().current!.messages.length, 2);
    await c.chat.send('and another');
    assert.equal(c.last().engine, 'iris-5b', 'IrisAI uses the chosen model');
    await c.end();
  });
  it('turns what needs a yes into a card, answered once, by id, against the stored call', async () => {
    const c = await chatWith(2);
    assert.equal((await c.chat.send('turn on wifi')).waiting, true);
    const card = await c.pendingCard();
    assert.equal((await c.chat.answerCard('not-a-card', 'once')).status, 'denied');
    assert.deepEqual(c.did(), []);
    assert.equal((await c.chat.answerCard(card.id, 'once')).status, 'done');
    await c.chat.idle();
    assert.equal(c.last().cards![0]!.state, 'done');
    assert.equal((await c.chat.answerCard(card.id, 'once')).status, 'denied', 'once means once');
    void c.chat.send('turn off wifi');
    await c.chat.answerCard((await c.pendingCard()).id, 'deny');
    await c.chat.idle();
    assert.equal(c.last().cards![0]!.state, 'cancelled');
    const log = new AuditLedger(path.join(c.home, 'audit.jsonl')).read(20);
    assert.ok(log.intact);
    assert.deepEqual(log.entries.filter((e) => e.action === 'switch').map((e) => e.approval), ['declined', 'approved']);
    await c.end();
  });
  it('asks before a model’s command even at level 1, and tells the model what came back', async () => {
    const c = await chatWith(1);
    void c.chat.send('try: ls -la', { source: 'chat' });
    const card = await c.pendingCard();
    assert.equal(card.detail, 'ls -la');
    assert.deepEqual(c.did(), []);
    await c.chat.answerCard(card.id, 'session');
    await c.chat.idle();
    assert.deepEqual(c.did(), ['shell ls -la']);
    assert.match(c.last().text, /got: done:/);
    await c.chat.send('try: ls -la');
    assert.equal(c.did().length, 2, '"for the session" covers that exact command');
    void c.chat.send('try: rm -rf Documents');
    await c.chat.answerCard((await c.pendingCard()).id, 'deny');
    await c.chat.idle();
    assert.equal(c.did().length, 2);
    const shell = new AuditLedger(path.join(c.home, 'audit.jsonl')).read(30).entries.filter((e) => e.action === 'shell.exec');
    assert.deepEqual(shell.map((e) => `${e.engine} ${e.approval} ${e.source ?? '-'}`), ['iris-5b declined -', 'iris-5b approved-session -', 'iris-5b approved chat']);
    await c.end();
  });
  it('shows exactly what a model would write; at level 3 a command is refused outright', async () => {
    const c = await chatWith(1);
    mkdirSync(path.join(c.home, 'Documents'), { recursive: true });
    writeFileSync(path.join(c.home, 'Documents/iris-note.txt'), 'old line\n');
    c.box.settings.perms = { ...ALL };
    void c.chat.send('save: new line');
    const card = await c.pendingCard();
    assert.ok(card.diff!.some((l) => l.sign === '-' && l.text === 'old line'));
    assert.ok(card.diff!.some((l) => l.sign === '+' && l.text === 'new line'));
    await c.chat.answerCard(card.id, 'once');
    await c.chat.idle();
    assert.equal(readFileSync(path.join(c.home, 'Documents/iris-note.txt'), 'utf8'), 'new line\n');
    await c.end();
    const three = await chatWith(3);
    await three.chat.send('try: id');
    assert.equal(three.last().cards![0]!.state, 'denied');
    assert.deepEqual(three.did(), []);
    await three.end();
  });
  it('Stop, a new message and level 5 all cancel what was waiting', async () => {
    const c = await chatWith(1);
    void c.chat.send('try: one');
    await c.pendingCard();
    c.chat.stop();
    await c.chat.idle();
    assert.equal(c.last().cards![0]!.state, 'cancelled');
    assert.equal(c.chat.state().busy, false);
    void c.chat.send('try: two');
    await c.pendingCard();
    await c.chat.send('open terminal');
    assert.equal(c.chat.state().current!.messages.at(-3)!.cards![0]!.state, 'cancelled');
    c.box.level = 5;
    await c.core.reconcile();
    c.chat.stopAll();
    assert.match((await c.chat.send('hello')).text, /turns Iris off/);
    assert.deepEqual(c.did(), ['launch lithe:terminal']);
    await c.end();
  });
  it('keeps conversations, but never what was attached', async () => {
    const c = await chatWith(2);
    c.chat.addAttachment({ kind: 'file', label: 'notes.txt', detail: '/x/notes.txt', truncated: false }, 'TOP-SECRET-CONTENT');
    assert.match((await c.chat.send('summarise this')).text, /read 1 attachment/);
    c.chat.dispose();
    const saved = readFileSync(c.file, 'utf8');
    assert.ok(saved.includes('notes.txt') && !saved.includes('TOP-SECRET-CONTENT'));
    assert.equal(statSync(c.file).mode & 0o777, 0o600);
    assert.equal(new IrisChat(c.deps).state().list.length, 1);
    await c.core.stop();
  });
  it('previews without doing, and says what Enter would meet', async () => {
    const c = await chatWith(2);
    const sum = await c.core.routeFast('what is 6 * 7', true);
    assert.deepEqual([sum.status, sum.asks], ['matched', false]);
    assert.match(sum.reply, /42/);
    assert.equal((await c.core.routeFast('turn on wifi', true)).asks, true);
    assert.equal((await c.core.routeFast('dark mode', true)).asks, false);
    c.box.level = 3;
    await c.core.reconcile();
    assert.equal((await c.core.routeFast('turn on wifi', true)).reason, 'level');
    assert.deepEqual(c.did(), [], 'a preview does nothing');
    assert.equal(new AuditLedger(path.join(c.home, 'audit.jsonl')).read(50).entries.filter((e) => e.engine === 'iris-pulse').length, 0, 'nor writes anything');
    await c.end();
  });
  it('picking a model turns the runtime on and pre-warms it', async () => {
    const c = await chatWith(2, { llm: false });
    assert.equal(c.core.router.listening, false);
    assert.deepEqual(await c.core.switchModel('iris-1b'), { ok: true });
    assert.equal(c.box.settings.llm, true);
    await until('the model to warm', () => c.core.router.loaded().includes('iris-1b'));
    await c.end();
  });
  it('offers a model only the tools the level leaves', () => {
    const names = (level: number) => (modelTools(fromHelper(level), ALL) as { function: { name: string } }[]).map((t) => t.function.name);
    assert.ok(names(0).includes('run_command') && names(1).includes('write_file'));
    assert.ok(!names(2).includes('read_file') && names(2).includes('run_command'));
    for (const name of ['run_command', 'write_file', 'read_file', 'delete_file', 'restart_service']) assert.ok(!names(3).includes(name), name);
    assert.deepEqual(names(5), []);
    assert.equal(toCall('run_command', '{"command":"a\\rb"}', () => null), null);
    assert.equal(toCall('open_app', '{"name":"nothing"}', () => null), null);
    assert.equal(toCall('set_switch', '{"switch":"wifi","state":"maybe"}', () => null), null);
    assert.equal(toCall('made_up', '{}', () => null), null);
    assert.equal(toCall('set_volume', 'not json', () => null), null);
  });
  it('changes accent, keyboard, text size and power profile by name, and refuses anything else', () => {
    const ask = (setting: string, value: string) => toCall('set_desktop_setting', JSON.stringify({ setting, value }), () => null);
    assert.deepEqual(ask('accent', 'Purple'), { tool: 'desktop.set', setting: 'accent', value: 'purple' });
    assert.deepEqual(ask('keyboard', 'gb'), { tool: 'desktop.set', setting: 'keyboard', value: 'gb' });
    assert.deepEqual(ask('keyboard', 'es:cat'), { tool: 'desktop.set', setting: 'keyboard', value: 'es:cat' });
    assert.deepEqual(ask('power_profile', 'performance'), { tool: 'desktop.set', setting: 'power_profile', value: 'performance' });
    assert.deepEqual(ask('text_scale', '1.15'), { tool: 'desktop.set', setting: 'text_scale', value: '1.15' });
    for (const [s, v] of [['accent', 'magenta'], ['keyboard', 'gb; rm -rf ~'], ['keyboard', '$(id)'], ['power_profile', 'turbo'], ['text_scale', '5'], ['dock', 'left']] as const) {
      assert.equal(ask(s, v), null, `${s}=${v}`);
    }
    const names = (level: number) => (modelTools(fromHelper(level), ALL) as { function: { name: string } }[]).map((t) => t.function.name);
    assert.ok(names(0).includes('set_desktop_setting'));
    // the run_command and write_file descriptions carry the rules about sudo and $(...)
    const described = (name: string) => JSON.stringify((modelTools(fromHelper(0), ALL) as { function: { name: string } }[]).find((t) => t.function.name === name));
    assert.match(described('run_command'), /never use sudo/);
    assert.match(described('write_file'), /saved literally/);
  });
  it('tells the model the live permissions, and offers the matching tools', () => {
    const own = (caps: Partial<Record<IrisCustomCap, IrisAccess>>) => customPolicy(perms('allow', caps), 2);
    const names = (p: IrisPolicy) => (modelTools(p, ALL) as { function: { name: string } }[]).map((t) => t.function.name);
    const line = (p: IrisPolicy, row: string) => permissionsPrompt(p, ALL).split('\n').find((l) => l.startsWith(`- ${row}:`))!;
    const everything = own({});
    assert.match(permissionsPrompt(everything, ALL), /followsSecurityLevel: false/);
    for (const row of ['readFiles', 'writeFiles', 'runCommands', 'network', 'interface', 'systemSettings']) assert.match(line(everything, row), /: Allow /, row);
    // with the interface and file writing allowed, both the theme switch and the file tool are offered
    assert.ok(names(everything).includes('set_switch') && names(everything).includes('write_file'));
    // changes show at once: ask, then block
    const asking = own({ write_files: 'ask', ui_toggles: 'ask' });
    assert.match(line(asking, 'writeFiles'), /: Ask /);
    assert.match(line(asking, 'interface'), /: Ask /);
    assert.ok(names(asking).includes('write_file') && names(asking).includes('set_switch'), 'ask is still offered');
    const blocked = own({ write_files: 'block', run_commands: 'block' });
    assert.match(line(blocked, 'writeFiles'), /: Block /);
    assert.match(line(blocked, 'runCommands'), /: Block /);
    assert.ok(!names(blocked).includes('write_file') && !names(blocked).includes('run_command'));
    assert.ok(names(blocked).includes('set_switch'));
    // following the level: says so, with the level
    assert.match(permissionsPrompt(fromHelper(2), ALL), /followsSecurityLevel: true \(security level 2/);
    assert.match(line(fromHelper(3), 'writeFiles'), /: Block /);
    // the instruction to answer from the list and to chain calls
    assert.match(permissionsPrompt(everything, ALL), /answer from this list/);
    assert.match(permissionsPrompt(everything, ALL), /several steps/);
  });
  it('tells the model which tier it is, and not to send people to support', async () => {
    const c = await chatWith(2);
    await c.chat.send('echo system');
    const prompt = c.last().text;
    assert.match(prompt, /running as Iris Core, the Qwen3 8B/);
    assert.match(prompt, /never tell the user to contact technical support/);
    assert.match(prompt, /## Current Permissions/);
    await c.end();
  });
  it('never leaves a blank bubble: an empty answer and a silent model say so', async () => {
    const c = await chatWith(2);
    await c.chat.send('go silent');
    assert.equal(c.last().status, 'error');
    assert.equal(c.last().error, 'empty');
    assert.ok(c.last().text.length > 10);
    const was = { ...CHAT_WAIT };
    CHAT_WAIT.firstMs = 300;
    CHAT_WAIT.idleMs = 300;
    try {
      await c.chat.send('go hang');
      assert.equal(c.last().error, 'timeout');
      assert.ok(c.last().text.length > 10);
    } finally {
      Object.assign(CHAT_WAIT, was);
    }
    // and a normal question afterwards still works
    assert.match((await c.chat.send('tell me a story')).text, /pretend answer/);
    await c.end();
  });
  it('maps lowercase XDG folder names to the real ones, only when that folder exists', () => {
    const home = dir('xdg-home');
    mkdirSync(path.join(home, 'Desktop'));
    mkdirSync(path.join(home, 'Documents'));
    mkdirSync(path.join(home, 'notes'));
    const at = (given: string) => { const r = resolveTarget(given, home, 2); return r.ok ? path.relative(realpathSync(home), r.path) : r.reason; };
    assert.equal(at('~/desktop/a.txt'), path.join('Desktop', 'a.txt'));
    assert.equal(at('documents/b.txt'), path.join('Documents', 'b.txt'));
    assert.equal(at('~/DOCUMENTS'), 'Documents');
    assert.equal(at('~/Desktop/c.txt'), path.join('Desktop', 'c.txt'));
    // no Music folder: the name stays as written; an existing lowercase folder is left alone
    assert.equal(at('~/music/d.mp3'), path.join('music', 'd.mp3'));
    assert.equal(at('~/notes/e.txt'), path.join('notes', 'e.txt'));
    mkdirSync(path.join(home, 'downloads'));
    mkdirSync(path.join(home, 'Downloads'));
    assert.equal(at('~/downloads/f'), path.join('downloads', 'f'));
  });
  it('switches the theme for "light mode" and "dark mode" in any wording', () => {
    const mk = (args: object) => toCall('set_switch', JSON.stringify(args), () => null);
    assert.deepEqual(mk({ switch: 'light_mode', state: 'on' }), { tool: 'switch', target: 'dark', value: false });
    assert.deepEqual(mk({ switch: 'light_mode', state: 'off' }), { tool: 'switch', target: 'dark', value: true });
    assert.deepEqual(mk({ switch: 'dark_mode', state: 'on' }), { tool: 'switch', target: 'dark', value: true });
    assert.deepEqual(mk({ switch: 'dark', state: 'off' }), { tool: 'switch', target: 'dark', value: false });
    assert.equal(mk({ switch: 'light_mode', state: 'maybe' }), null);
  });
  it('reads text aloud without code or markup', () => {
    assert.equal(speakable('**Done.** Use `ls`:\n```bash\nls -la\n```'), 'Done. Use ls:');
    assert.ok(speakable('a. '.repeat(400)).length <= 400);
    assert.equal(withoutThinking('<think>hmm</think>Yes'), 'Yes');
    assert.equal(withoutThinking('<think>still going'), '');
  });
});

describe('attachments and diffs', () => {
  it('attaches text from the home folder, never keys or LitheOS’s own files', () => {
    const home = dir('attach');
    for (const d of ['proj/sub', 'proj/node_modules', '.ssh', '.config/lithe']) mkdirSync(path.join(home, d), { recursive: true });
    writeFileSync(path.join(home, 'proj/a.txt'), 'alpha');
    writeFileSync(path.join(home, 'proj/sub/b.txt'), 'beta');
    writeFileSync(path.join(home, 'proj/.env'), 'PASSWORD=1');
    writeFileSync(path.join(home, 'proj/node_modules/x.js'), 'skipped');
    writeFileSync(path.join(home, 'proj/bin'), Buffer.from([1, 0, 2]));
    writeFileSync(path.join(home, '.ssh/id'), 'KEY');
    symlinkSync(path.join(home, '.ssh/id'), path.join(home, 'proj/link'));
    assert.deepEqual(collectFile(path.join(home, 'proj/a.txt'), home, 2, 100), { ok: true, text: 'alpha', truncated: false });
    for (const p of ['.ssh/id', 'proj/link', '/etc/passwd']) assert.deepEqual(collectFile(path.resolve(home, p), home, 2, 100), { ok: false, error: 'protected' }, p);
    assert.deepEqual(collectFile(path.join(home, 'proj/bin'), home, 2, 100), { ok: false, error: 'unreadable' });
    const folder = collectFolder(path.join(home, 'proj'), home, 2, 10_000);
    assert.ok(folder.ok);
    assert.ok(folder.text.includes('alpha') && folder.text.includes('beta'));
    for (const secret of ['KEY', 'PASSWORD', 'skipped', '.env', 'link']) assert.ok(!folder.text.includes(secret), secret);
    assert.deepEqual(collectFolder(path.join(home, '.ssh'), home, 3, 100), { ok: false, error: 'protected' });
    const big = collectFile(path.join(home, 'proj/a.txt'), home, 2, 3);
    assert.ok(big.ok && big.truncated && big.text === 'alp');
  });
  it('strips a terminal’s colours and overwritten lines', () => {
    assert.equal(cleanTerminal('\x1b]0;title\x07\x1b[32mana@pc\x1b[0m$ ls\r\n10%\r50%\r100%\r\nfile\r\n', 1000).text, 'ana@pc$ ls\n100%\nfile');
  });
  it('shows every changed line', () => {
    const before = Array.from({ length: 40 }, (_, i) => `l${i}`).join('\n');
    const diff = lineDiff(before, before.replace('l5\n', 'five\n').replace('l30\n', ''))!;
    assert.deepEqual(diff.filter((l) => l.sign !== ' ').map((l) => `${l.sign}${l.text}`), ['-l5', '+five', '-l30']);
    assert.ok(diff.some((l) => l.text === '…') && diff.length < 25);
    assert.equal(lineDiff('x\n'.repeat(3000), ''), null);
  });
});

// ------------------------------------------------------------------ the user's own permissions

const perms = (value: IrisAccess, patch: Partial<IrisPermissions> = {}): IrisPermissions => ({
  ...(Object.fromEntries(IRIS_CUSTOM_CAPS.map((c) => [c, value])) as IrisPermissions),
  ...patch,
});
const ownFile = (follow: boolean, capabilities: IrisPermissions) => JSON.stringify({ followSecurityLevel: follow, capabilities });
const levelText = (level: number) => readFileSync(path.join(process.env.IRIS_POLICIES!, `${level}.json`), 'utf8');

describe('followSecurityLevel: false', () => {
  /** What the real lithe-security wrote, before the level was changed again and again. */
  const written = () => readFileSync(path.join(process.env.IRIS_POLICIES!, 'custom.json'), 'utf8');

  it('reads the file the real lithe-security writes', () => {
    assert.deepEqual(parseCustom(written()), {
      followSecurityLevel: false,
      capabilities: perms('allow', { write_files: 'ask', system_settings: 'ask', voice_wake: 'block' }),
    });
  });
  it('replaces the ceiling at every level, 5 included, and reads the same whatever the level', () => {
    const rows = [0, 1, 2, 3, 4, 5].map((level) => {
      const { policy } = loadPolicy(levelText(level), level, written());
      assert.equal(policy.enabled, true, `level ${level}`);
      assert.equal(policy.origin, 'custom-policy');
      assert.equal(policy.allowNetworkAccess, true);
      return JSON.stringify(accessOf(policy));
    });
    assert.equal(new Set(rows).size, 1);
    assert.deepEqual(JSON.parse(rows[0]!), perms('allow', { write_files: 'ask', system_settings: 'ask', voice_wake: 'block' }));
  });
  it('is the level again when switched back on; a damaged file turns Iris off', () => {
    const following = ownFile(true, perms('allow'));
    for (const level of [0, 1, 2, 3, 4, 5]) assert.deepEqual(loadPolicy(levelText(level), level, following).policy, fromHelper(level), `level ${level}`);
    for (const bad of [undefined, '', '{', '{"followSecurityLevel":false}', ownFile(false, perms('allow', { run_commands: 'yes' as IrisAccess }))]) {
      const l = loadPolicy(levelText(0), 0, bad);
      assert.deepEqual([l.policy.enabled, l.source], [false, 'invalid'], String(bad));
    }
    // no file at all: nobody ever chose, so the level decides
    assert.deepEqual(loadPolicy(levelText(3), 3, null).policy, fromHelper(3));
  });
  it('starts from what is in force, so the switch alone gives nothing more', () => {
    const off = { settings: true, readFiles: false, writeFiles: false, terminal: false };
    for (const level of [0, 1, 2, 3, 4, 5]) {
      for (const switches of [ALL, off]) {
        const seeded = accessOf(fromHelper(level), switches);
        const before = accessOf(fromHelper(level), switches);
        const after = accessOf(customPolicy(seeded, level));
        for (const cap of IRIS_CUSTOM_CAPS) assert.ok(IRIS_ACCESS.indexOf(after[cap]) <= IRIS_ACCESS.indexOf(before[cap]), `level ${level} ${cap}: ${before[cap]} -> ${after[cap]}`);
      }
    }
    assert.deepEqual(accessOf(fromHelper(5)), perms('block'));
    assert.equal(accessOf(fromHelper(0), off).run_commands, 'block', 'the older switches count');
  });
  it('knows when a change gives Iris more (the password is then always asked)', () => {
    assert.equal(widens(fromHelper(5), customPolicy(perms('block'), 5)), true, 'Iris back on');
    assert.equal(widens(fromHelper(0), customPolicy(perms('block'), 0)), true, 'handing the rules to the user');
    const base = customPolicy(perms('ask'), 2);
    assert.equal(widens(base, customPolicy(perms('ask', { run_commands: 'allow' }), 2)), true);
    assert.equal(widens(base, customPolicy(perms('ask', { run_commands: 'block' }), 2)), false);
    assert.equal(widens(base, fromHelper(5)), false);
    assert.equal(widens(customPolicy(perms('block'), 0), fromHelper(0)), true, 'back to a level that allows more');
  });
  it('lets each permission be Allow, Ask or Block; the older switches no longer apply', () => {
    const none = { settings: false, readFiles: false, writeFiles: false, terminal: false };
    const decide = (access: IrisAccess, c: 'file_read' | 'file_write' | 'file_delete' | 'shell_exec' | 'ui_toggle' | 'system_setting') =>
      evaluate(c, customPolicy(perms(access), 5), none, c === 'file_write');
    for (const c of ['file_read', 'file_write', 'file_delete', 'shell_exec', 'ui_toggle', 'system_setting'] as const) {
      assert.deepEqual(decide('allow', c), { decision: 'allow' }, c);
      assert.deepEqual(decide('ask', c), { decision: 'confirm' }, c);
      assert.deepEqual(decide('block', c), { decision: 'deny', reason: 'custom' }, c);
    }
    for (const c of ['volume', 'app_launch', 'media', 'brightness', 'info'] as const) assert.equal(evaluate(c, customPolicy(perms('block'), 5), none).decision, 'allow', c);
    assert.equal(customPolicy(perms('allow', { network_access: 'block' }), 0).allowNetworkAccess, false);
    assert.equal(customPolicy(perms('allow', { model_downloads: 'block' }), 0).allowNetworkAccess, false);
    assert.equal(customPolicy(perms('allow', { network_access: 'ask' }), 0).askDownload, true);
  });
  it('does not let "write files" get round "run commands", and keeps keys out of reach', async () => {
    const t = runner(5);
    t.box.policy = customPolicy(perms('allow', { run_commands: 'block' }), 5);
    assert.equal((await t.r.run({ tool: 'file.write', path: 'Documents/plain.txt', content: 'a' }, 'iris-5b')).status, 'done');
    for (const p of ['.bashrc', '.config/autostart/x.desktop']) assert.equal((await t.r.run({ tool: 'file.write', path: p, content: 'x' }, 'iris-5b')).reason, 'custom', p);
    t.box.policy = customPolicy(perms('allow', { run_commands: 'ask' }), 5);
    assert.equal((await t.r.run({ tool: 'file.write', path: '.bashrc', content: 'x' }, 'iris-5b')).status, 'cancelled', 'asked, and refused');
    t.box.policy = customPolicy(perms('allow'), 0);
    for (const p of ['.ssh/id_ed25519', '/etc/passwd', '.config/lithe/settings.json']) assert.equal((await t.r.run({ tool: 'file.read', path: p }, 'iris-5b')).reason, 'protected', p);
  });

  it('works at Security Level 5 and survives every level change', async () => {
    const t = coreWith(5);
    // following: level 5 is off
    await t.core.reconcile();
    assert.equal((await t.core.routeFast('turn on wifi')).status, 'disabled');
    assert.deepEqual(await t.core.downloadTier('iris-1b', 'start'), { ok: false, error: 'disabled' });

    t.box.custom = written();
    await t.core.reconcile();
    const state = t.core.state();
    assert.deepEqual([state.policy.followSecurityLevel, state.policy.enabled, state.policy.level, state.policy.origin], [false, true, 5, 'custom-policy']);
    assert.equal(t.core.router.listening, true);
    assert.equal((await t.core.routeFast('dark mode')).status, 'done');
    assert.equal((await t.core.executeTool({ tool: 'shell.exec', command: 'id' })).status, 'done');
    assert.deepEqual(await t.core.downloadTier('iris-1b', 'start'), { ok: true });
    await t.core.idle();
    assert.deepEqual(t.store.installed(), ['iris-1b']);

    const chosen = state.policy.custom;
    for (const level of [0, 3, 4, 5, 2, 5]) {
      t.box.level = level;
      await t.core.reconcile();
      const now = t.core.state().policy;
      assert.deepEqual([now.enabled, now.level, now.network, now.custom], [true, level, true, chosen], `level ${level}`);
      assert.equal((await t.core.routeFast('turn on wifi', true)).asks, true, `level ${level}: system settings still ask`);
      assert.equal((await t.core.routeFast('dark mode')).status, 'done', `level ${level}`);
      assert.equal(t.core.wakeAllowed, false, 'voice_wake: block');
    }

    // switched back on: level 5 turns it all off again, and the choices are kept
    t.box.custom = ownFile(true, chosen);
    await t.core.reconcile();
    assert.equal(t.core.state().policy.enabled, false);
    assert.equal(t.core.router.listening, false);
    assert.deepEqual(t.core.state().policy.custom, chosen);
    assert.equal((await t.core.routeFast('dark mode')).status, 'disabled');

    const log = new AuditLedger(path.join(t.home, 'audit.jsonl')).read(200);
    assert.ok(log.intact);
    assert.ok(log.entries.every((e) => e.policy === 'security-level' || e.policy === 'custom-policy'), 'every line says whose rules');
    const by = (action: string) => new Set(log.entries.filter((e) => e.action === action).map((e) => e.policy));
    assert.deepEqual([...by('shell.exec')], ['custom-policy']);
    assert.deepEqual([...by('switch')], ['custom-policy']);
    assert.ok(by('policy').has('security-level') && by('policy').has('custom-policy'));
    await t.core.stop();
  });
  it('shows a changed "whose rules" in the ledger', () => {
    const file = path.join(dir('audit-policy'), 'audit.jsonl');
    const log = new AuditLedger(file);
    log.add({ engine: 'iris-pulse', action: 'switch', target: 'a', approval: 'not-needed', result: 'done', level: 5, policy: 'custom-policy' });
    assert.equal(log.read().intact, true);
    writeFileSync(file, readFileSync(file, 'utf8').replace('"policy":"custom-policy"', '"policy":"security-level"'));
    assert.equal(log.read().intact, false);
  });
  it('"Ask" for downloads asks first; a refusal downloads nothing', async () => {
    const t = coreWith(4);
    t.box.custom = ownFile(false, perms('allow', { model_downloads: 'ask' }));
    await t.core.reconcile();
    assert.deepEqual(await t.core.downloadTier('whisper-tiny', 'start'), { ok: false, error: 'declined' });
    assert.deepEqual(t.fetched, []);
    t.box.answer = 'session';
    assert.deepEqual(await t.core.downloadTier('whisper-tiny', 'start'), { ok: true });
    await t.core.idle();
    assert.deepEqual(await t.core.downloadTier('iris-1b', 'start'), { ok: true });
    await t.core.idle();
    assert.equal(t.box.asked.length, 2, 'the yes for the session covers the next one');
    // a change of the permissions ends it; "block" refuses without asking
    t.box.custom = ownFile(false, perms('allow', { network_access: 'block' }));
    await t.core.reconcile();
    assert.deepEqual(await t.core.downloadTier('whisper-base', 'start'), { ok: false, error: 'blocked' });
    assert.equal(t.box.asked.length, 2);
    await t.core.stop();
  });
  it('"Ask" for the wake call keeps the microphone closed until a yes', async () => {
    const t = coreWith(4);
    t.box.custom = ownFile(false, perms('allow', { voice_wake: 'ask' }));
    t.box.answer = 'deny';
    t.box.settings.voice = { ...t.box.settings.voice, wake: true };
    await t.core.reconcile();
    assert.equal(t.core.wakeAllowed, true);
    assert.equal(t.core.wakeConsented, false);
    await until('the refusal to switch it off', () => !t.box.settings.voice.wake);
    t.box.answer = 'once';
    t.box.settings.voice = { ...t.box.settings.voice, wake: true };
    await t.core.reconcile();
    await until('the yes', () => t.core.wakeConsented);
    // "once": switching it off ends it
    t.box.answer = 'deny';
    t.box.settings.voice = { ...t.box.settings.voice, wake: false };
    await t.core.reconcile();
    assert.equal(t.core.wakeConsented, false);
    const listener = listening({ wakeConsent: () => false });
    listener.voice.reconcile();
    assert.deepEqual([listener.open(), listener.voice.state().status], [false, 'asking']);
    listener.voice.dispose();
    await t.core.stop();
  });
  it('a model’s command runs unasked only with "Allow", and never unasked by voice', async () => {
    const c = await chatWith(5);
    c.box.custom = ownFile(false, perms('allow'));
    await c.core.reconcile();
    await c.chat.send('try: uptime', { source: 'chat' });
    assert.deepEqual(c.did(), ['shell uptime']);
    void c.chat.send('try: reboot', { source: 'voice' });
    await c.chat.answerCard((await c.pendingCard()).id, 'deny');
    await c.chat.idle();
    assert.equal(c.did().length, 1);
    c.box.custom = ownFile(false, perms('allow', { run_commands: 'ask' }));
    await c.core.reconcile();
    void c.chat.send('try: uptime', { source: 'chat' });
    await c.pendingCard();
    c.chat.stop();
    await c.chat.idle();
    await c.end();
  });
});

describe('Continue (VS Code, VSCodium)', () => {
  it('writes the config, and keeps a copy of one it did not write', () => {
    const home = dir('continue');
    const yaml = continueYaml(['iris-1b', 'iris-13b'], 'iris-13b', true);
    for (const needle of ['schema: v1', 'model: iris-active', 'model: iris-13b', 'apiBase: http://127.0.0.1:11434/v1', 'apiKey: lithe-local', '- autocomplete']) assert.ok(yaml.includes(needle), needle);
    // without split residency, autocomplete would swap models at every pause in typing
    assert.ok(!continueYaml(['iris-1b', 'iris-13b'], 'iris-13b', false).includes('- autocomplete'));
    writeFileSync(path.join(TMP, 'continue.yaml'), yaml);
    assert.equal(writeContinueConfig(home, yaml, false).ok, true);
    assert.equal(writeContinueConfig(home, yaml, false).ok, true, 'its own file is simply updated');
    writeFileSync(path.join(home, '.continue/config.yaml'), 'mine: true\n');
    assert.deepEqual(writeContinueConfig(home, yaml, false), { ok: false, error: 'exists', path: path.join(home, '.continue/config.yaml') });
    const r = writeContinueConfig(home, yaml, true);
    assert.ok(r.ok && r.backup && readFileSync(r.backup, 'utf8') === 'mine: true\n');
  });
});

describe('translations', () => {
  const tables = { en, es, ca } as Record<string, Record<string, string>>;
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  it('has every key in the three languages, with the same placeholders', () => {
    const wrong: string[] = [];
    for (const [key, text] of Object.entries(tables.en!)) {
      for (const lang of ['es', 'ca']) {
        if (!tables[lang]![key]) wrong.push(`${lang} lacks ${key}`);
        else if (placeholders(tables[lang]![key]!) !== placeholders(text)) wrong.push(`${lang} placeholders differ: ${key}`);
      }
    }
    assert.deepEqual(wrong, []);
  });
  it('has the keys built from templates (the type check cannot see those)', () => {
    const family = (prefix: string, names: readonly (string | number)[], suffix = '') => names.map((n) => `${prefix}${n}${suffix}`);
    const wanted = [
      ...family('iris.deny.', ['disabled', 'level', 'custom', 'capability', 'protected', 'invalid', 'locked']),
      ...family('iris.cap.', IRIS_CUSTOM_CAPS),
      ...family('iris.cap.', IRIS_CUSTOM_CAPS, '.desc'),
      ...family('iris.access.', IRIS_ACCESS),
      ...family('iris.log.policy.', ['security-level', 'custom-policy']),
      'settings.sec.why.custom',
      ...family('iris.thing.', [...IRIS_SWITCHES, 'volume', 'brightness']),
      ...family('iris.metric.', IRIS_METRICS),
      ...family('iris.reply.media.', ['play', 'pause', 'next', 'previous', 'nothing']),
      ...family('settings.iris.tier.', IRIS_TIER_IDS),
      ...family('settings.iris.compat.', ['zero', 'instant', 'balanced', 'exceeds', 'heavy.vram', 'heavy.ram']),
      ...family('settings.iris.phase.', ['runtime', 'model', 'verifying', 'paused', 'failed']),
      ...family('settings.iris.error.', ['checksum', 'space', 'network', 'blocked', 'declined', 'runtime', 'disabled', 'busy', 'not-installed', 'unknown-tier', 'failed']),
      ...family('settings.iris.context.', ['default', 'long16', 'long32', 'cpu']),
      ...family('settings.iris.perm.', IRIS_CAPABILITIES),
      ...family('settings.iris.perm.', IRIS_CAPABILITIES, '.desc'),
      ...family('settings.iris.ide.', ['no-model', 'blocked', 'failed']),
      ...family('settings.iris.audit.engine.', ['user', 'system']),
      ...family('settings.iris.audit.approval.', ['not-needed', 'approved', 'approved-session', 'declined', 'blocked']),
      ...family('settings.iris.audit.result.', ['done', 'failed', 'denied', 'cancelled']),
      ...family('inst.level.', [0, 1, 2, 3, 4, 5]),
      'settings.sec.why.policy',
      ...family('iris.app.view.', ['chat', 'models', 'permissions']),
      ...family('iris.chat.error.', ['no-model', 'off', 'disabled', 'gaming', 'failed']),
      ...family('iris.attach.', ['file', 'folder', 'terminal']),
      ...family('iris.attach.error.', ['disabled', 'protected', 'unreadable', 'empty', 'limit']),
      ...family('iris.talk.error.', ['disabled', 'not-ready', 'no-mic', 'busy', 'nothing', 'failed']),
      ...family('iris.card.', ['done', 'denied', 'failed', 'cancelled']),
      ...family('iris.code.error.', ['no-editor', 'invalid', 'failed']),
      ...family('iris.speech.', IRIS_VOICE_MODEL_IDS),
      ...family('iris.voice.status.', ['off', 'asking', 'blocked', 'locked', 'no-model', 'no-runtime', 'no-mic', 'listening', 'awaiting', 'recording', 'transcribing', 'speaking']),
      ...family('iris.log.filter.', ['all', 'pulse', 'voice', 'models']),
      ...family('iris.log.source.', IRIS_SOURCES),
      ...family('iris.do.media.', ['play', 'pause', 'next', 'previous']),
      ...family('iris.do.', ['set', 'raise', 'lower', 'open', 'settings', 'security', 'timer', 'alarm', 'timerCancel']),
    ];
    assert.deepEqual(wanted.filter((key) => !(key in tables.en!)), []);
  });
  it('has every literal key the Iris code names', () => {
    const files = ['system/services/iris/core.ts', 'system/services/iris/tools.ts', 'system/services/iris/index.ts', 'system/services/iris/host.ts', 'apps/settings/pages/iris/Iris.tsx', 'apps/installer/stages/Edition.tsx', 'apps/installer/stages/Review.tsx', 'apps/installer/stages/Installing.tsx'];
    files.push('system/services/iris/chat.ts', 'shell/spotlight/Spotlight.tsx');
    for (const d of ['apps/iris', 'shared/ui/iris']) files.push(...readdirSync(path.join(REPO, d)).filter((f) => f.endsWith('.tsx')).map((f) => `${d}/${f}`));
    const missing: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(path.join(REPO, f), 'utf8').matchAll(/'((?:iris\.(?:reply|ask|unit|timer|alarm|do|app|picker|pill|chat|composer|attach|talk|card|code|install|telemetry|storage|tuning|speech|perm|voice|log|spot|follow|cap|access)|settings\.iris|settings\.kw|settings\.gm|inst\.iris|inst\.installing|inst\.review|admin\.reason)\.[\w.-]*[\w])'/g)) {
        // (voice.* and chat.* are also names in the activity log)
        if (!(m[1]! in tables.en!)) missing.push(`${f}: ${m[1]}`);
      }
    }
    assert.deepEqual(missing, []);
  });
  it('answers in each language', async () => {
    for (const lang of ['es', 'ca'] as const) {
      const t = runner(2, [], { lang: () => lang });
      const r = await t.r.run({ tool: 'volume', percent: 40, relative: false }, 'iris-pulse');
      assert.equal(r.reply, `${translate(lang, 'iris.reply.volume', { value: 40 })} ${translate(lang, 'iris.reply.was', { old: '50%' })}`);
      assert.notEqual(r.reply, translate('en', 'iris.reply.volume', { value: 40 }));
    }
  });
});

describe('Iris Auto', () => {
  after(() => Promise.all(openChats.splice(0).map((end) => end())));
  const none = { attachments: 0, attachedChars: 0 };
  it('sorts messages into light, standard and heavy, in three languages', () => {
    for (const m of ['what is the capital of France', 'turn on dark mode', 'create text.txt', 'change the accent to purple', 'crea notas.txt', 'obre el terminal']) {
      assert.equal(classify(m, none), 'light', m);
    }
    for (const m of ['create notes.txt and then open it', 'summarize the file I attached', 'comprueba el disco y luego borra los temporales', 'resumeix aquest text', '1. make a folder\n2. move the files into it']) {
      assert.equal(classify(m, none), 'standard', m);
    }
    for (const m of ['refactor this function to be faster', 'debug this stack trace', 'depura este código', 'analitza aquest projecte sencer', 'explain:\n```js\nlet a = 1\n```']) {
      assert.equal(classify(m, none), 'heavy', m);
    }
    assert.equal(classify('look at this', { attachments: 1, attachedChars: 200 }), 'standard');
    assert.equal(classify('look at these', { attachments: 3, attachedChars: 200 }), 'heavy');
    assert.equal(classify('look at this', { attachments: 1, attachedChars: 9000 }), 'heavy');
  });
  it('only ever picks a downloaded tier that this computer can run', () => {
    const card8 = { ram: 16 * 1024 ** 3, vram: 8 * 1024 ** 3, gpu: 'test' };
    const big = { ram: 64 * 1024 ** 3, vram: 48 * 1024 ** 3, gpu: 'test' };
    const all = ['iris-1b', 'iris-5b', 'iris-13b', 'iris-27b'] as const;
    // 8 GB of video memory: nothing above Iris Core fits, whatever is downloaded
    assert.deepEqual((['light', 'standard', 'heavy'] as const).map((c) => pickTier(c, all, card8, true)), ['iris-1b', 'iris-5b', 'iris-5b']);
    assert.deepEqual((['light', 'standard', 'heavy'] as const).map((c) => pickTier(c, all, big, true)), ['iris-1b', 'iris-5b', 'iris-27b']);
    // not downloaded = never chosen
    assert.equal(pickTier('heavy', ['iris-1b'], big, true), 'iris-1b');
    assert.equal(pickTier('light', ['iris-5b'], big, true), 'iris-5b');
    assert.equal(pickTier('standard', ['iris-1b', 'iris-13b'], big, true), 'iris-13b', 'between two equally near, the stronger');
    assert.equal(pickTier('standard', ['iris-1b', 'iris-27b'], big, true), 'iris-1b', 'the nearer to Iris Core');
    assert.equal(pickTier('light', [], big, true), null);
    // nothing usable downloaded: the lightest there is, rather than nothing
    assert.equal(pickTier('heavy', ['iris-27b'], card8, true), 'iris-27b');
  });
  it('answers each message with the tier it needs, ending the one in memory first', async () => {
    const c = await chatWith(2, { installed: ['iris-1b', 'iris-5b', 'iris-13b'] });
    assert.deepEqual(await c.core.switchModel('auto'), { ok: true });
    assert.equal(c.box.settings.model, 'auto');
    assert.equal(c.core.state().auto, true);
    assert.equal(c.core.state().selected, 'iris-1b', 'before the first answer: the lightest');
    await c.chat.send('tell me a story');
    assert.equal(c.last().engine, 'iris-1b');
    assert.equal(c.last().auto, true);
    assert.deepEqual(c.core.router.loaded(), ['iris-1b']);
    await c.chat.send('refactor this function to be faster');
    assert.equal(c.last().engine, 'iris-5b', 'the 8 GB card stops at Iris Core');
    assert.equal(c.core.state().selected, 'iris-5b');
    // (with 16 GB of memory Iris Spark may stay in main memory beside a bigger tier: the card holds one model)
    assert.deepEqual(c.core.router.loaded().filter((t) => t !== 'iris-1b'), ['iris-5b']);
    await c.chat.send('what is 2 plus 2 in words');
    assert.equal(c.last().engine, 'iris-1b');
    assert.ok(c.core.router.loaded().includes('iris-1b'));
    // a fixed choice is left alone
    await c.core.switchModel('iris-5b');
    assert.equal(c.core.state().auto, false);
    await c.chat.send('tell me a story');
    assert.equal(c.last().engine, 'iris-5b');
    assert.equal(c.last().auto, undefined);
    assert.deepEqual(await c.core.switchModel('auto'), { ok: true });
    await c.core.deleteTier('iris-13b');
    assert.equal(c.box.settings.model, 'auto', 'deleting a tier keeps Auto');
    await c.end();
  });
  it('is not offered with nothing downloaded', async () => {
    const c = await chatWith(2, { installed: [] });
    assert.deepEqual(await c.core.switchModel('auto'), { ok: false, error: 'not-installed' });
    await c.end();
  });
});

describe('tool history sent to a model', () => {
  after(() => Promise.all(openChats.splice(0).map((end) => end())));
  const card = (over: object) => ({ id: 'c1', tool: 'switch', title: 'Turn on: Dark Mode', detail: '', state: 'done', reply: 'Switched to Dark Mode. (before: light mode)', fn: { name: 'set_switch', args: '{"switch":"dark_mode","state":"on"}' }, ...over }) as never;
  it('sends finished tools as tool_calls and tool messages, never as bracketed text', () => {
    const out = assistantHistory({ id: 'm', role: 'assistant', time: '', text: 'Done.', cards: [card({}), card({ id: 'c2', state: 'failed', reply: 'It failed.' })] });
    assert.equal(out.length, 4);
    assert.deepEqual(out[0], {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'set_switch', arguments: '{"switch":"dark_mode","state":"on"}' } },
        { id: 'c2', type: 'function', function: { name: 'set_switch', arguments: '{"switch":"dark_mode","state":"on"}' } },
      ],
    });
    assert.deepEqual(out[1], { role: 'tool', tool_call_id: 'c1', content: 'done: Switched to Dark Mode. (before: light mode)' });
    assert.equal(out[2]!.role, 'tool');
    assert.deepEqual(out[3], { role: 'assistant', content: 'Done.' });
    assert.ok(!JSON.stringify(out).includes('[Turn on'), 'nothing to imitate');
  });
  it('leaves out cards that never finished and keeps plain answers plain', () => {
    const out = assistantHistory({ id: 'm', role: 'assistant', time: '', text: 'Hello', cards: [card({ state: 'pending' }), card({ id: 'p', fn: undefined })] });
    assert.deepEqual(out, [{ role: 'assistant', content: 'Hello' }]);
  });
  it('cleans pretend results out of conversations saved before', () => {
    const out = assistantHistory({ id: 'm', role: 'assistant', time: '', text: '[Turn off: Dark Mode: done, Switched to Light Mode.]\nAll set.' });
    assert.deepEqual(out, [{ role: 'assistant', content: 'All set.' }]);
  });
  it('recognises a model printing a result instead of calling the tool', () => {
    assert.equal(looksLikeFakeTool('[Run this command as you: done, ok]'), true);
    assert.equal(looksLikeFakeTool('Sure.\n[Write this file: failed]\nbye'), true);
    assert.equal(looksLikeFakeTool('Use arrays like [1, 2, 3] and [a: b]'), false);
    assert.equal(looksLikeFakeTool('I turned it on'), false);
    assert.equal(stripFakeTool('[Turn off Dark Mode: done, ok]\nDone.'), 'Done.');
  });
  it('a real conversation sends the earlier tool use as structured messages', async () => {
    const c = await chatWith(0, { installed: ['iris-1b'] });
    void c.chat.send('try: ls -la', { source: 'chat' });
    await until('the answer', () => c.chat.state().current?.messages.at(-1)?.status === 'done' || !!c.chat.state().current?.messages.at(-1)?.cards?.some((k) => k.state === 'pending'));
    const waiting = c.chat.state().current!.messages.at(-1)!.cards?.find((k) => k.state === 'pending');
    if (waiting) await c.chat.answerCard(waiting.id, 'once');
    await c.chat.idle();
    const conversation = c.chat.state().current!;
    const done = conversation.messages.at(-1)!.cards!.find((k) => k.fn);
    assert.equal(done?.fn?.name, 'run_command', 'the call the model made is kept');
    const history = (c.chat as unknown as { history(c: unknown, a: unknown, t: string): { role: string; tool_calls?: unknown[]; content: string }[] }).history(conversation, { id: 'x', role: 'assistant', time: '', text: '' }, 'iris-1b');
    assert.ok(history.some((m) => m.role === 'assistant' && m.tool_calls?.length), 'a tool_calls message');
    assert.ok(history.some((m) => m.role === 'tool'), 'and its result');
    assert.ok(!history.some((m) => /^\[.*: (done|failed)/m.test(m.content)), 'no bracketed text');
    assert.match(history[0]!.content, /Current desktop settings \(live\)/);
    assert.match(history[0]!.content, /- accent: blue/);
    await c.end();
  });
});

describe('desktop settings: before and after', () => {
  it('says what a setting was, and reads them all on request', async () => {
    const { r, host } = runner(0);
    const accent = await r.run({ tool: 'desktop.set', setting: 'accent', value: 'purple' }, 'iris-pulse');
    assert.equal(accent.reply, 'Accent colour changed from blue to purple.');
    const same = await r.run({ tool: 'desktop.set', setting: 'accent', value: 'blue' }, 'iris-pulse');
    assert.equal(same.reply, 'Accent colour was already blue; nothing changed.');
    const read = await r.run({ tool: 'desktop.get' }, 'iris-pulse');
    assert.equal(read.status, 'done');
    assert.match(read.output!, /^theme: light$/m);
    assert.match(read.output!, /^accent: blue$/m);
    assert.deepEqual(validCall({ tool: 'desktop.get' }), { tool: 'desktop.get' });
    assert.deepEqual(toCall('get_desktop_settings', '{}', () => null), { tool: 'desktop.get' });
    assert.ok(host.did.includes('desktop accent purple'));
  });
  it('offers the read-only tool to a model at every level that allows information', () => {
    const names = (level: number) => (modelTools(fromHelper(level), ALL) as { function: { name: string } }[]).map((t) => t.function.name);
    assert.ok(names(0).includes('get_desktop_settings') && names(2).includes('get_desktop_settings'));
  });
});

// ------------------------------------------------------------------ the app suite: Personal Graph, intents, files, store

describe('the Personal Graph', () => {
  const note = (id: string, title: string, body: string, over: Partial<GraphEntity> = {}): GraphEntity => ({ id, app: 'notes', kind: 'Note', title, body, updated: 1000, ...over });
  it('finds records by word and prefix, best match first, with the match marked', () => {
    const g = new PersonalGraph(':memory:');
    g.upsert(note('a', 'Flight', 'The flight to Lisbon departs on Thursday'));
    g.upsert(note('b', 'Shopping', 'milk, eggs and bread'));
    g.upsert(note('c', 'Lisbon hotel', 'Booking number 7731'));
    const hits = g.search({ text: 'lisb' });
    assert.deepEqual(hits.map((h) => h.entity.id).sort(), ['a', 'c']);
    assert.equal(hits[0]!.entity.id, 'c', 'a title match ranks above a body match');
    assert.match(hits.find((h) => h.entity.id === 'a')!.snippet, /«Lisbon»/);
    assert.equal(g.search({ text: 'milk eggs' }).length, 1, 'every word must match');
    assert.equal(g.search({ text: 'milk lisbon' }).length, 3, 'when nothing has every word, any word will do');
    assert.equal(g.search({ text: 'zzz' }).length, 0);
    g.close();
  });
  it('folds case and accents, and never reads typed text as query syntax', () => {
    const g = new PersonalGraph(':memory:');
    g.upsert(note('a', 'Café', 'Reservar mesa en el café'));
    assert.equal(g.search({ text: 'CAFE' }).length, 1);
    for (const nasty of ['"', '""', 'a OR b', 'NEAR(', '*', 'title:x', "'; DROP TABLE entities; --", '(', '-x', '^']) assert.doesNotThrow(() => g.search({ text: nasty }), nasty);
    assert.equal(g.count(), 1);
    assert.equal(ftsQuery('   '), null);
    assert.equal(ftsQuery('a"b'), '"a"* "b"*');
    g.close();
  });
  it('keeps each app to its own namespace and removes only that', () => {
    const g = new PersonalGraph(':memory:');
    g.upsert(note('n1', 'Idea', 'ship the thing'));
    g.upsert({ id: 't1', app: 'tasks', kind: 'Task', title: 'Ship the thing', body: 'ship', updated: 1 });
    assert.equal(g.search({ text: 'ship' }).length, 2);
    assert.deepEqual(g.search({ text: 'ship', app: 'tasks' }).map((h) => h.entity.id), ['t1']);
    assert.deepEqual(g.search({ text: 'ship', kind: 'Note' }).map((h) => h.entity.id), ['n1']);
    g.clearApp('tasks');
    assert.equal(g.count('tasks'), 0);
    assert.equal(g.count('notes'), 1);
    assert.equal(g.search({ text: 'ship' }).length, 1, 'the index went with the records');
    g.close();
  });
  it('replaces a record that is saved again, and forgets one that is removed', () => {
    const g = new PersonalGraph(':memory:');
    g.upsert(note('a', 'One', 'alpha'));
    g.upsert(note('a', 'One', 'beta'));
    assert.equal(g.count(), 1);
    assert.equal(g.search({ text: 'alpha' }).length, 0);
    assert.equal(g.search({ text: 'beta' }).length, 1);
    g.remove('notes', 'Note', 'a');
    assert.equal(g.search({ text: 'beta' }).length, 0);
    assert.equal(g.get('notes', 'Note', 'a'), null);
    g.close();
  });
  it('refuses records that are not valid', () => {
    const g = new PersonalGraph(':memory:');
    assert.equal(g.upsert({ ...note('a', 'x', 'y'), app: 'nope' as never }), false);
    assert.equal(g.upsert({ ...note('a', 'x', 'y'), kind: 'Nope' as never }), false);
    assert.equal(g.upsert(note('', 'x', 'y')), false);
    assert.equal(g.upsert(note('a', 'x', 'y'.repeat(300 * 1024))), false);
    assert.equal(g.upsert(note('a', 'x', 'y', { meta: { big: 'z'.repeat(5000) } })), false);
    assert.equal(g.count(), 0);
    g.close();
  });
  it('keeps its records between runs', () => {
    const file = path.join(dir('graph'), 'sub', 'personal-graph.db');
    const a = new PersonalGraph(file);
    a.upsert(note('a', 'Persisted', 'still here', { meta: { due: '2026-12-05', flagged: true, from: null } }));
    a.close();
    const b = new PersonalGraph(file);
    const got = b.search({ text: 'still' })[0]!.entity;
    assert.equal(got.title, 'Persisted');
    assert.deepEqual(got.meta, { due: '2026-12-05', flagged: true, from: null });
    b.close();
  });
  it('answers in well under 10 ms with thousands of records', () => {
    const g = new PersonalGraph(path.join(dir('graph-speed'), 'g.db'));
    const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet'];
    for (let i = 0; i < 3000; i++) g.upsert(note(`n${i}`, `Note ${i} ${words[i % 10]}`, `${words[(i * 3) % 10]} ${words[(i * 7) % 10]} lorem ipsum dolor sit amet ${i}`));
    g.search({ text: 'warm up' });
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) g.search({ text: `${words[i % 10]} ${words[(i + 3) % 10]}`, limit: 10 });
    const each = (performance.now() - t0) / 50;
    console.log(`# personal graph: ${each.toFixed(2)} ms per search over ${g.count()} records`);
    assert.ok(each < 10, `${each} ms`);
    g.close();
  });
});

describe('app intents and onscreen awareness', () => {
  it('accepts only well-formed calls to an app that has the verb', () => {
    assert.deepEqual(validIntent({ app: 'notes', verb: 'search', target: 'lisbon' }), { app: 'notes', verb: 'search', target: 'lisbon' });
    assert.deepEqual(validIntent({ app: 'tasks', verb: 'create', target: 'Call Anna', options: { due: '2026-12-05' } }), { app: 'tasks', verb: 'create', target: 'Call Anna', options: { due: '2026-12-05' } });
    for (const bad of [
      null,
      {},
      { app: 'nope', verb: 'open' },
      { app: 'notes', verb: 'delete' },
      { app: 'monitor', verb: 'create', target: 'x' },
      { app: 'preview', verb: 'search', target: 'x' },
      { app: 'notes', verb: 'create' },
      { app: 'notes', verb: 'create', target: '   ' },
      { app: 'notes', verb: 'open', target: 'a\0b' },
      { app: 'notes', verb: 'open', target: 'x'.repeat(5000) },
      { app: 'tasks', verb: 'create', target: 'x', options: { 'bad key': 'v' } },
      { app: 'tasks', verb: 'create', target: 'x', options: 'due' },
    ]) assert.equal(validIntent(bad), null, JSON.stringify(bad));
    assert.deepEqual(validCall({ tool: 'app.intent', app: 'notes', verb: 'open', target: 'x' }), { tool: 'app.intent', app: 'notes', verb: 'open', target: 'x' });
    assert.equal(validCall({ tool: 'app.intent', app: 'notes', verb: 'rm' }), null);
  });
  it('runs what an app registered and says so when it is not there', async () => {
    const reg = new IntentRegistry();
    assert.equal(reg.has('notes'), false);
    assert.deepEqual(await reg.invoke({ app: 'notes', verb: 'search', target: 'a' }, 'nope'), { ok: false, reply: 'nope' });
    reg.register('notes', { search: (r) => ({ ok: true, reply: `found ${r.target}` }), summarize: () => { throw new Error('boom'); } });
    assert.deepEqual(reg.available(), [{ app: 'notes', verbs: ['search', 'summarize'] }]);
    assert.equal((await reg.invoke({ app: 'notes', verb: 'search', target: 'x' }, 'nope')).reply, 'found x');
    assert.equal((await reg.invoke({ app: 'notes', verb: 'open' }, 'nope')).reply, 'nope', 'a verb the app lacks');
    assert.equal((await reg.invoke({ app: 'notes', verb: 'summarize' }, 'nope')).ok, false, 'a failing app does not break the caller');
    reg.unregister('notes');
    assert.equal(reg.has('notes'), false);
  });
  it('knows what the last focused app window shows, and forgets it when it closes', () => {
    let now = 1_000_000;
    const tr = new ContextTracker(() => now);
    assert.equal(tr.snapshot().appId, null);
    tr.windows({ windows: [{ id: 1, appId: 'lithe:notes', title: 'Notes' }, { id: 2, appId: 'firefox.desktop', title: 'Docs' }], activeId: 1 });
    tr.report('lithe:notes', { item: '/home/a/Notes/Flight.md', selection: 'Lisbon' });
    assert.deepEqual({ ...tr.snapshot(), at: 0 }, { appId: 'lithe:notes', title: 'Notes', item: '/home/a/Notes/Flight.md', selection: 'Lisbon', at: 0 });
    // the quick search takes the focus: nothing is active, but the notes window is still the one being worked in
    tr.windows({ windows: [{ id: 1, appId: 'lithe:notes', title: 'Notes' }], activeId: null });
    assert.equal(tr.snapshot().selection, 'Lisbon');
    // another app is focused: its (absent) report is what counts
    tr.windows({ windows: [{ id: 1, appId: 'lithe:notes', title: 'Notes' }, { id: 2, appId: 'firefox.desktop', title: 'Docs' }], activeId: 2 });
    assert.equal(tr.snapshot().item, null);
    assert.equal(tr.snapshot().title, 'Docs');
    tr.windows({ windows: [{ id: 1, appId: 'lithe:notes', title: 'Notes' }], activeId: 1 });
    tr.report('lithe:notes', { selection: null });
    assert.equal(tr.snapshot().selection, null);
    assert.equal(tr.snapshot().item, '/home/a/Notes/Flight.md', 'a report only changes the fields it names');
    tr.report('lithe:notes', { selection: 'x'.repeat(5000) });
    assert.equal(tr.snapshot().selection!.length, 2000);
    now += 7 * 60 * 60 * 1000;
    assert.equal(tr.snapshot().item, null, 'an app that stopped reporting is not what is on screen');
    tr.windows({ windows: [], activeId: null });
    assert.equal(tr.snapshot().appId, null, 'the window closed');
    assert.equal(describeContext({ appId: null, title: '', item: null, selection: null, at: 0 }, () => null), '');
    assert.equal(describeContext({ appId: 'lithe:notes', title: 'Notes', item: '/a.md', selection: 'hi', at: 0 }, () => 'Notes'), 'App: Notes\nWindow: Notes\nOpen item: /a.md\nSelected text: hi');
  });
});

/** Apps and a store for the tools to reach. */
function suiteBridge(over: { access?: Partial<AppAccessMap>; active?: GraphApp[] } = {}) {
  const log: string[] = [];
  const box = {
    access: { ...DEFAULT_APP_ACCESS, notes: 'allow', tasks: 'allow', monitor: 'allow', preview: 'allow', store: 'allow', ...over.access } as AppAccessMap,
    active: over.active ?? (['notes', 'tasks', 'monitor', 'preview', 'store'] as GraphApp[]),
  };
  const apps: AppsBridge = {
    state: () => ({ access: box.access, active: box.active }),
    intent: async (req) => (log.push(`${req.app}.${req.verb} ${req.target ?? ''} ${req.content ?? ''}`.trim()), { ok: true, reply: `did ${req.app}.${req.verb}`, output: 'result' }),
    screen: () => ({ app: 'notes', text: 'App: Notes\nWindow: Flight' }),
    store: {
      search: async (q) => `- VLC (package: vlc, source: apt) for ${q}`,
      info: (pkg) => (pkg === 'vlc' ? { name: 'VLC', source: 'Debian APT', sizeBytes: 5 * 1024 ** 2, installed: false } : pkg === 'lithe-notes' ? { name: 'Notes', source: 'LitheOS', installed: true } : null),
      install: async (p, s) => (log.push(`install ${s}:${p}`), { ok: true, message: `${p} installed` }),
      remove: async (p, s, purge) => (log.push(`remove ${s}:${p}${purge ? ' purge' : ''}`), { ok: true, message: `${p} removed` }),
    },
  };
  return { apps, log, box };
}

describe('moving, renaming, listing and deleting files by name', () => {
  const put = (home: string, rel: string, text = 'x') => {
    mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    writeFileSync(path.join(home, rel), text);
  };
  it('finds a file by its name without the extension, or in other letter case', () => {
    const d = dir('locate');
    writeFileSync(path.join(d, 'Success.txt'), '1');
    writeFileSync(path.join(d, 'report.pdf'), '1');
    writeFileSync(path.join(d, 'Budget.md'), '1');
    writeFileSync(path.join(d, 'Budget.pdf'), '1');
    writeFileSync(path.join(d, 'Holiday photos.zip'), '1');
    const found = (name: string) => locateExisting(path.join(d, name));
    assert.deepEqual(found('Success'), { ok: true, path: path.join(d, 'Success.txt'), via: 'extension', extension: '.txt' });
    assert.deepEqual(found('Success.txt'), { ok: true, path: path.join(d, 'Success.txt'), via: 'exact', extension: '' });
    assert.equal((found('success') as { path: string }).path, path.join(d, 'Success.txt'), 'other letter case');
    assert.equal((found('REPORT') as { path: string }).path, path.join(d, 'report.pdf'));
    assert.equal((found('Holiday') as { path: string }).path, path.join(d, 'Holiday photos.zip'), 'the one file that starts with it');
    const two = found('Budget');
    assert.equal(two.ok, false);
    assert.equal((two as { reason: string }).reason, 'ambiguous', 'two extensions fit: never guess');
    assert.deepEqual((two as { candidates: string[] }).candidates, ['Budget.md', 'Budget.pdf']);
    const none = found('Taxes');
    assert.deepEqual(none, { ok: false, reason: 'missing', candidates: [] });
    assert.deepEqual(locateExisting(path.join(d, 'nowhere', 'x')), { ok: false, reason: 'missing', candidates: [] });
    assert.deepEqual((found('Bud') as { candidates: string[] }).candidates, ['Budget.md', 'Budget.pdf'], 'nearby names are offered');
  });
  it('moves, renames, reads and deletes "~/Success" when only Success.txt exists', async () => {
    const { r, home, audit } = runner(0);
    put(home, 'Success.txt', 'well done');
    mkdirSync(path.join(home, 'Documents/Done'), { recursive: true });
    const read = await r.run({ tool: 'file.read', path: '~/Success' }, 'iris-5b');
    assert.equal(read.status, 'done');
    assert.equal(read.output, 'well done');
    const rename = await r.run({ tool: 'file.move', from: '~/Success', to: '~/Victory' }, 'iris-5b');
    assert.equal(rename.status, 'done', rename.reply);
    assert.ok(existsSync(path.join(home, 'Victory.txt')), 'a new name without an extension keeps the old one');
    assert.ok(!existsSync(path.join(home, 'Success.txt')));
    assert.match(rename.reply, /Success\.txt/);
    assert.match(rename.reply, /Found Success\.txt for “Success”/);
    const into = await r.run({ tool: 'file.move', from: 'Victory', to: 'Documents/Done/' }, 'iris-5b');
    assert.equal(into.status, 'done', into.reply);
    assert.ok(existsSync(path.join(home, 'Documents/Done/Victory.txt')), 'into the folder, keeping its name');
    const toFolder = await r.run({ tool: 'file.move', from: 'Documents/Done/Victory.txt', to: 'Documents' }, 'iris-5b');
    assert.equal(toFolder.status, 'done');
    assert.ok(existsSync(path.join(home, 'Documents/Victory.txt')), 'an existing folder as the destination');
    const del = await r.run({ tool: 'file.delete', path: 'Documents/Victory' }, 'iris-5b');
    assert.equal(del.status, 'done', del.reply);
    assert.ok(!existsSync(path.join(home, 'Documents/Victory.txt')));
    assert.deepEqual(audit.filter((a) => a.action === 'file.move').map((a) => a.result), ['done', 'done', 'done']);
  });
  it('lists the candidates instead of guessing, and says what is missing', async () => {
    const { r, home, audit, host } = runner(0);
    put(home, 'Budget.md');
    put(home, 'Budget.pdf');
    const two = await r.run({ tool: 'file.delete', path: 'Budget' }, 'iris-5b');
    assert.equal(two.status, 'failed');
    assert.equal(two.reason, 'ambiguous');
    assert.match(two.reply, /- Budget\.md/);
    assert.match(two.reply, /- Budget\.pdf/);
    assert.ok(existsSync(path.join(home, 'Budget.md')) && existsSync(path.join(home, 'Budget.pdf')), 'nothing was deleted');
    const gone = await r.run({ tool: 'file.move', from: 'Taxes', to: 'Documents' }, 'iris-5b');
    assert.equal(gone.status, 'failed');
    assert.equal(gone.reason, 'missing');
    assert.ok(!host.did.some((d) => d.startsWith('trash')));
    assert.deepEqual(audit.slice(-2).map((a) => `${a.action} ${a.result}`), ['file.delete failed', 'file.move failed'], 'a near miss is written down as a failed try, not a refusal');
  });
  it('never overwrites, never moves what is protected or leaves the home folder', async () => {
    const { r, home } = runner(2, ['once', 'once', 'once', 'once', 'once']);
    put(home, 'a.txt', 'A');
    put(home, 'b.txt', 'B');
    const clash = await r.run({ tool: 'file.move', from: 'a.txt', to: 'b.txt' }, 'iris-5b');
    assert.equal(clash.reason, 'exists');
    assert.equal(readFileSync(path.join(home, 'b.txt'), 'utf8'), 'B');
    assert.equal((await r.run({ tool: 'file.move', from: 'Documents', to: 'Elsewhere' }, 'iris-5b')).reason, 'protected', 'Documents stays');
    assert.equal((await r.run({ tool: 'file.move', from: 'a.txt', to: '/etc/a.txt' }, 'iris-5b')).reason, 'protected');
    assert.equal((await r.run({ tool: 'file.move', from: '.ssh/id_ed25519', to: 'stolen' }, 'iris-5b')).reason, 'protected');
    assert.equal((await r.run({ tool: 'file.move', from: 'a.txt', to: '.config/lithe/settings.json' }, 'iris-5b')).reason, 'protected');
    assert.equal((await r.run({ tool: 'file.move', from: 'a.txt', to: 'missing-folder/a.txt' }, 'iris-5b')).reason, 'missing');
    assert.equal((await r.run({ tool: 'file.move', from: '../../etc/passwd', to: 'x' }, 'iris-5b')).reason, 'protected');
    assert.ok(existsSync(path.join(home, 'a.txt')));
  });
  it('asks before moving (above level 0), shows both paths, and refuses at level 3', async () => {
    const { r, home, asked } = runner(2, ['once']);
    put(home, 'Success.txt');
    const moved = await r.run({ tool: 'file.move', from: 'Success', to: 'Documents' }, 'iris-5b');
    assert.equal(moved.status, 'done');
    assert.equal(asked.length, 1);
    assert.match(asked[0]!, new RegExp(`${path.join(home, 'Success.txt').replace(/[.\\]/g, '\\$&')}\\n→ .*Documents`), 'the real file found, and where it goes');
    const level2 = runner(2, ['deny']);
    put(level2.home, 'q.txt');
    assert.equal((await level2.r.run({ tool: 'file.move', from: 'q', to: 'Documents' }, 'iris-5b')).status, 'cancelled');
    assert.ok(existsSync(path.join(level2.home, 'q.txt')));
    const locked = runner(3);
    put(locked.home, 'q.txt');
    for (const call of [{ tool: 'file.move', from: 'q', to: 'Documents' }, { tool: 'file.list', path: '.' }] as IrisToolCall[]) assert.equal((await locked.r.run(call, 'iris-5b')).status, 'denied', call.tool);
    const level0 = runner(0);
    put(level0.home, 'q.txt');
    assert.equal((await level0.r.run({ tool: 'file.move', from: 'q', to: 'Documents' }, 'iris-5b')).status, 'done');
    assert.deepEqual(level0.asked, [], 'level 0 asks about nothing');
  });
  it('lists a folder, folders first, hiding what starts with a dot', async () => {
    const { r, home } = runner(0);
    put(home, 'zeta.txt');
    put(home, 'alpha.md');
    put(home, '.hidden');
    const out = await r.run({ tool: 'file.list', path: '~' }, 'iris-5b');
    assert.equal(out.status, 'done');
    const lines = out.output!.split('\n');
    assert.equal(lines[0], 'Documents/');
    assert.ok(lines.indexOf('alpha.md') < lines.indexOf('zeta.txt'));
    assert.ok(!lines.includes('.hidden'));
    assert.equal((await r.run({ tool: 'file.list', path: 'zeta.txt' }, 'iris-5b')).status, 'failed', 'a file is not a folder');
    assert.equal((await r.run({ tool: 'file.list', path: '.ssh' }, 'iris-5b')).status, 'done', 'level 0 may look anywhere in the home folder');
    assert.equal((await runner(1).r.run({ tool: 'file.list', path: '.ssh' }, 'iris-5b')).reason, 'protected', 'from level 1, never into keys');
  });
  it('still creates files that do not exist and leaves exact names alone', async () => {
    const { r, home } = runner(0);
    put(home, 'notes.txt', 'old');
    assert.equal((await r.run({ tool: 'file.write', path: 'brand-new', content: 'hello' }, 'iris-5b')).status, 'done');
    assert.equal(readFileSync(path.join(home, 'brand-new'), 'utf8'), 'hello', 'a write never goes looking for another file');
    assert.equal((await r.run({ tool: 'file.read', path: 'notes.txt' }, 'iris-5b')).output, 'old');
  });
  it('offers a model the new file tools exactly where the level allows them', () => {
    const names = (level: number) => (modelTools(fromHelper(level), ALL) as { function: { name: string } }[]).map((t) => t.function.name);
    for (const level of [0, 1]) for (const n of ['list_files', 'move_file', 'delete_file', 'read_file']) assert.ok(names(level).includes(n), `${n} at ${level}`);
    // level 2: the policy table has no rows for reading or writing files, but deleting, and so moving, is allowed (asked)
    assert.ok(names(2).includes('move_file') && !names(2).includes('list_files') && !names(2).includes('read_file'));
    assert.ok(!names(3).includes('move_file') && !names(3).includes('list_files'));
    assert.ok(!names(5).includes('move_file'));
    assert.deepEqual(toCall('list_files', '{"path":"Documents"}', () => null), { tool: 'file.list', path: 'Documents' });
    assert.deepEqual(toCall('move_file', '{"from":"~/Success","to":"~/Documents"}', () => null), { tool: 'file.move', from: '~/Success', to: '~/Documents' });
    assert.equal(toCall('move_file', '{"from":"a"}', () => null), null);
    assert.match(JSON.stringify(modelTools(fromHelper(0), ALL)), /never tell the user to type mv/);
  });
});

describe('what Iris may do with an app, and with the Store', () => {
  const intent = (app: GraphApp, verb: IntentVerb, target = 'x'): IrisToolCall => ({ tool: 'app.intent', app, verb, target, ...(verb === 'create' ? { content: 'body' } : {}) });
  it('runs an allowed app intent and writes it to the log', async () => {
    const s = suiteBridge();
    const { r, audit } = runner(1, [], { apps: s.apps });
    const res = await r.run(intent('notes', 'search', 'lisbon'), 'iris-5b', { source: 'spotlight' });
    assert.equal(res.status, 'done');
    assert.equal(res.output, 'result');
    assert.deepEqual(s.log, ['notes.search lisbon']);
    assert.deepEqual(audit.at(-1), { engine: 'iris-5b', action: 'app.intent', target: 'notes.search lisbon', approval: 'not-needed', result: 'done', level: 1, source: 'spotlight' });
  });
  it('asks when the app is on Ask, for reading and for creating, and not for opening', async () => {
    const s = suiteBridge({ access: { notes: 'ask' } });
    const { r, asked } = runner(1, ['once', 'once'], { apps: s.apps });
    assert.equal((await r.run(intent('notes', 'open'), 'iris-5b')).status, 'done');
    assert.deepEqual(asked, [], 'opening an app is no read of its records');
    assert.equal((await r.run(intent('notes', 'summarize'), 'iris-5b')).status, 'done');
    assert.equal((await r.run(intent('notes', 'create', 'Idea'), 'iris-5b')).status, 'done');
    assert.equal(asked.length, 2);
    assert.match(asked[1]!, /Create in Notes: Idea/);
    assert.match(asked[1]!, /body/, 'everything that would be written is shown');
  });
  it('refuses a blocked app and one that is not installed, whatever else is allowed', async () => {
    const s = suiteBridge({ access: { notes: 'block' }, active: ['notes', 'tasks'] });
    const { r, audit } = runner(0, [], { apps: s.apps });
    const blocked = await r.run(intent('notes', 'search'), 'iris-5b');
    assert.equal(blocked.reason, 'app');
    assert.match(blocked.reply, /blocked for Iris/);
    const missing = await r.run(intent('monitor', 'summarize'), 'iris-5b');
    assert.equal(missing.reason, 'noapp');
    assert.match(missing.reply, /isn't installed/);
    assert.deepEqual(s.log, [], 'nothing reached an app');
    assert.deepEqual(audit.map((a) => `${a.approval}/${a.result}`), ['blocked/denied', 'blocked/denied']);
    assert.equal((await runner(0).r.run(intent('notes', 'open'), 'iris-5b')).reason, 'noapp', 'without a bridge there are no apps');
  });
  it('follows the security level: free at 0, asks to change at 2, none from 3', async () => {
    const free = runner(0, [], { apps: suiteBridge().apps });
    assert.equal((await free.r.run(intent('tasks', 'create', 'Pack'), 'iris-5b')).status, 'done');
    assert.deepEqual(free.asked, []);
    const two = runner(2, ['once'], { apps: suiteBridge().apps });
    assert.equal((await two.r.run(intent('tasks', 'search'), 'iris-5b')).status, 'done', 'reading at Standard');
    assert.deepEqual(two.asked, []);
    assert.equal((await two.r.run(intent('tasks', 'create', 'Pack'), 'iris-5b')).status, 'done');
    assert.equal(two.asked.length, 1, 'a change is asked about at Standard');
    for (const level of [3, 4, 5]) {
      const locked = runner(level, [], { apps: suiteBridge().apps });
      for (const verb of ['search', 'create'] as const) assert.equal((await locked.r.run(intent('tasks', verb), 'iris-5b')).status === 'done', false, `${verb} at ${level}`);
    }
    assert.equal((await runner(3, [], { apps: suiteBridge().apps }).r.run(intent('notes', 'open'), 'iris-5b')).status, 'done', 'opening an app is like launching one');
  });
  it('lets the app switches decide on their own once Iris stops following the level', async () => {
    const own = (apps: Partial<AppAccessMap>) => {
      const s = suiteBridge({ access: apps });
      const t = runner(3, ['once', 'once'], { apps: s.apps });
      t.box.policy = customPolicy({ read_files: 'block', write_files: 'block', run_commands: 'block', network_access: 'block', ui_toggles: 'block', system_settings: 'allow', voice_wake: 'block', model_downloads: 'block' }, 3);
      return { ...t, s };
    };
    const allowed = own({ notes: 'allow' });
    assert.equal((await allowed.r.run(intent('notes', 'create', 'Idea'), 'iris-5b')).status, 'done', 'file switches off, the app is still on');
    assert.deepEqual(allowed.asked, []);
    const ask = own({ notes: 'ask' });
    assert.equal((await ask.r.run(intent('notes', 'search'), 'iris-5b')).status, 'done');
    assert.equal(ask.asked.length, 1);
    assert.equal((await own({ notes: 'block' }).r.run(intent('notes', 'search'), 'iris-5b')).reason, 'app');
  });
  it('shows what is on screen only for an app that allows it', async () => {
    const s = suiteBridge();
    const { r } = runner(1, [], { apps: s.apps });
    const out = await r.run({ tool: 'screen.context' }, 'iris-5b');
    assert.equal(out.status, 'done');
    assert.match(out.output!, /Window: Flight/);
    s.box.access.notes = 'block';
    assert.equal((await r.run({ tool: 'screen.context' }, 'iris-5b')).reason, 'app');
  });
  it('searches the store freely and installs only with an approval card that says what, from where and how big', async () => {
    const s = suiteBridge({ access: { store: 'ask' } });
    const { r, asked, audit } = runner(2, ['once', 'once', 'deny'], { apps: s.apps });
    const found = await r.run({ tool: 'store.search', query: 'video player' }, 'iris-5b');
    assert.equal(found.status, 'done', 'reading is free at Standard');
    assert.match(found.output!, /VLC/);
    assert.equal(asked.length, 1, 'with the store on Ask even a search asks');
    s.box.access.store = 'allow';
    const ok = await r.run({ tool: 'store.install', packageName: 'vlc', source: 'apt' }, 'iris-5b');
    assert.equal(ok.status, 'done');
    assert.deepEqual(s.log, ['install apt:vlc']);
    assert.match(asked[1]!, /Install VLC \(Debian APT · 5 MB\)/);
    const declined = await r.run({ tool: 'store.install', packageName: 'vlc', source: 'apt' }, 'iris-5b');
    assert.equal(declined.status, 'cancelled');
    assert.equal(s.log.length, 1);
    assert.deepEqual(audit.filter((a) => a.action === 'store.install').map((a) => `${a.approval}/${a.result}`), ['approved/done', 'declined/cancelled']);
    assert.equal((await r.run({ tool: 'store.install', packageName: 'nope', source: 'apt' }, 'iris-5b')).status === 'done', false);
  });
  it('never removes the core desktop, and asks before removing anything else', async () => {
    const s = suiteBridge({ access: { store: 'ask' } });
    const { r, asked } = runner(0, ['once'], { apps: s.apps });
    for (const pkg of ['lithe-shell', 'lithe-settings', 'lithe-store', 'lithe-files', 'lithe-terminal', 'lithe-iris', 'network-manager', 'xserver-xorg-core']) {
      const res = await r.run({ tool: 'store.remove', packageName: pkg, source: 'apt', purgeData: false }, 'iris-5b');
      assert.equal(res.reason, 'protected', pkg);
    }
    assert.deepEqual(s.log, []);
    const ok = await r.run({ tool: 'store.remove', packageName: 'lithe-notes', source: 'lithe', purgeData: true }, 'iris-5b');
    assert.equal(ok.status, 'done');
    assert.deepEqual(s.log, ['remove lithe:lithe-notes purge']);
    assert.equal(asked.length, 1, 'with the store on Ask, removing software is asked about even at level 0');
    assert.match(asked[0]!, /Remove Notes \(LitheOS\) and delete its data/);
  });
  it('holds installs to the level and to "system settings" when Iris has its own rules', async () => {
    const s = suiteBridge();
    for (const level of [3, 4]) assert.equal((await runner(level, ['once'], { apps: s.apps }).r.run({ tool: 'store.install', packageName: 'vlc', source: 'apt' }, 'iris-5b')).status === 'done', false, `level ${level}`);
    const own = (sys: IrisAccess) => {
      const t = runner(3, ['once'], { apps: s.apps });
      t.box.policy = customPolicy({ read_files: 'allow', write_files: 'allow', run_commands: 'block', network_access: 'allow', ui_toggles: 'allow', system_settings: sys, voice_wake: 'block', model_downloads: 'allow' }, 3);
      return t;
    };
    assert.equal((await own('block').r.run({ tool: 'store.install', packageName: 'vlc', source: 'apt' }, 'iris-5b')).reason, 'custom');
    assert.equal((await own('allow').r.run({ tool: 'store.install', packageName: 'vlc', source: 'apt' }, 'iris-5b')).status, 'done');
    assert.equal(validCall({ tool: 'store.install', packageName: '--force', source: 'apt' }), null, 'a name that could be an option');
    assert.equal(validCall({ tool: 'store.install', packageName: 'a b', source: 'apt' }), null);
    assert.equal(validCall({ tool: 'store.install', packageName: 'x', source: 'snap' }), null);
    assert.equal(validCall({ tool: 'store.install', packageName: 'org.gimp.GIMP', source: 'flatpak' })?.tool, 'store.install');
  });
  it('tells a model about the apps that are installed, allowed and not blocked', () => {
    const names = (policy: IrisPolicy, apps?: { access: AppAccessMap; active: GraphApp[] }) => (modelTools(policy, ALL, apps) as { function: { name: string; parameters: { properties: { app?: { enum: string[] } } } } }[]);
    const everything = { access: { ...DEFAULT_APP_ACCESS, notes: 'allow', tasks: 'ask', monitor: 'allow', preview: 'allow', store: 'allow' } as AppAccessMap, active: ['notes', 'tasks', 'monitor', 'preview', 'store'] as GraphApp[] };
    const at1 = names(fromHelper(1), everything);
    assert.deepEqual(at1.find((t) => t.function.name === 'app_intent')!.function.parameters.properties.app!.enum, ['notes', 'tasks', 'monitor', 'preview']);
    for (const n of ['store_search', 'store_install', 'store_remove', 'screen_context']) assert.ok(at1.some((t) => t.function.name === n), n);
    assert.ok(!names(fromHelper(1)).some((t) => ['app_intent', 'store_search', 'screen_context'].includes(t.function.name)), 'no apps given, no app tools');
    const blocked = names(fromHelper(1), { ...everything, access: { ...everything.access, notes: 'block', tasks: 'block', monitor: 'block', preview: 'block' } });
    assert.ok(!blocked.some((t) => t.function.name === 'app_intent'));
    const removed = names(fromHelper(1), { ...everything, active: ['tasks'] });
    assert.deepEqual(removed.find((t) => t.function.name === 'app_intent')!.function.parameters.properties.app!.enum, ['tasks']);
    assert.ok(!removed.some((t) => t.function.name === 'store_install'), 'the store is not installed');
    assert.ok(!names(fromHelper(3), everything).some((t) => t.function.name === 'store_install'), 'level 3: no installing');
    assert.ok(names(fromHelper(3), everything).some((t) => t.function.name === 'app_intent'), 'level 3 still opens apps');
    assert.deepEqual(
      names(fromHelper(3), everything).find((t) => t.function.name === 'app_intent')!.function.parameters.properties.app!.enum,
      ['notes', 'tasks', 'monitor', 'preview']
    );
    const prompt = permissionsPrompt(fromHelper(1), ALL, everything);
    assert.match(prompt, /- app notes: Allow/);
    assert.match(prompt, /- app tasks: Ask/);
    assert.match(prompt, /- app store: Allow/);
    assert.deepEqual(toCall('app_intent', '{"app":"tasks","verb":"create","target":"Call Anna","due":"2026-12-05","flagged":true}', () => null), {
      tool: 'app.intent', app: 'tasks', verb: 'create', target: 'Call Anna', options: { due: '2026-12-05', flagged: 'true' },
    });
    assert.deepEqual(toCall('store_install', '{"package":"vlc","source":"apt"}', () => null), { tool: 'store.install', packageName: 'vlc', source: 'apt' });
    assert.equal(toCall('app_intent', '{"app":"mail","verb":"open"}', () => null), null);
  });
  it('has every translation the new tools and apps need, in three languages', () => {
    const want = [
      ...['missing', 'ambiguous', 'exists', 'app', 'noapp', 'candidates'].map((k) => `iris.deny.${k}`),
      ...['open', 'search', 'create', 'summarize'].map((v) => `iris.do.intent.${v}`),
      ...GRAPH_APPS.flatMap((a) => [`iris.app.${a}`, `iris.app.${a}.desc`]),
      ...['lithe', 'edition', 'apt', 'flatpak', 'all'].map((s) => `store.source.${s}`),
      ...['resolving', 'downloading', 'installing', 'removing'].map((s) => `store.stage.${s}`),
      ...NATIVE_APPS.flatMap((a) => [a.nameKey, a.summaryKey]),
      ...['today', 'scheduled', 'flagged', 'all', 'done'].map((v) => `tasks.empty.${v}`),
      ...['monitor.kill.title', 'monitor.kill.message', 'monitor.quit.title', 'monitor.quit.message', 'store.installed', 'store.removed', 'store.updated', 'store.remove.message', 'store.remove.message.data'],
      ...EDITIONS.map((e) => `inst.edition.${e.id}`),
    ];
    const missing = want.filter((k) => !(k in en) || !(k in es) || !(k in ca));
    assert.deepEqual(missing, []);
    // each of the apps the user can install has a name and a line about it in every language
    for (const lang of ['en', 'es', 'ca'] as const) for (const a of NATIVE_APPS.filter((n) => !n.planned)) assert.notEqual(translate(lang, a.nameKey), a.nameKey, `${lang} ${a.id}`);
  });
});

describe('routing file and app work to a model that calls tools', () => {
  it('recognises work on files, notes, tasks and apps in three languages, and leaves chat alone', () => {
    for (const yes of [
      'move ~/Success to ~/Documents',
      'rename Success.txt to Victory',
      'delete the file called report',
      'create a note about my trip',
      'add a task to call Anna',
      'install vlc from the app store',
      'show which process is using my vram',
      'mueve el archivo Success a Documentos',
      'borra la carpeta de descargas',
      'crea una nota con la lista de la compra',
      'esborra el fitxer Success',
      'mou ~/Success a Documents',
      'afegeix una tasca per trucar a l\'Anna',
      'open /etc/hosts',
    ]) assert.equal(wantsTools(yes), true, yes);
    for (const no of ['tell me a story', 'what is the capital of France', 'explain how photosynthesis works', 'hola, ¿cómo estás?', 'quina hora és', 'summarize the plot of Hamlet']) assert.equal(wantsTools(no), false, no);
  });
  it('picks a tool-calling tier for file work, if one is downloaded and fits', () => {
    const big = { ram: 64 * 1024 ** 3, vram: 24 * 1024 ** 3, gpu: 'x' };
    const card8 = { ram: 16 * 1024 ** 3, vram: 8 * 1024 ** 3, gpu: 'x' };
    assert.equal(IRIS_TIERS.find((t) => t.id === 'iris-1b')!.reliableTools, false);
    for (const t of ['iris-5b', 'iris-13b', 'iris-27b']) assert.equal(IRIS_TIERS.find((x) => x.id === t)!.reliableTools, true, t);
    const all = ['iris-1b', 'iris-5b', 'iris-13b'] as const;
    assert.equal(pickTier('light', all, big, true), 'iris-1b', 'a quick question: the lightest');
    assert.equal(pickTier('light', all, big, true, true), 'iris-5b', 'file work: not Spark');
    assert.equal(pickTier('standard', all, big, true, true), 'iris-5b');
    assert.equal(pickTier('heavy', all, big, true, true), 'iris-13b');
    assert.equal(pickTier('light', ['iris-1b', 'iris-13b'], card8, true, true), 'iris-1b', 'a tier the card can not hold is not chosen: Spark is all that is left');
    assert.equal(pickTier('light', ['iris-1b'], big, true, true), 'iris-1b', 'only Spark downloaded: it is still used');
    assert.equal(pickTier('light', [], big, true, true), null);
  });
  it('sends file work to a tool-calling tier in IrisAI (Auto) and in the quick search', async () => {
    const c = await chatWith(1, { installed: ['iris-1b', 'iris-5b'] });
    try {
      await c.core.switchModel('auto');
      await c.chat.send('tell me a story');
      assert.equal(c.last().engine, 'iris-1b');
      await c.chat.send('move ~/Success to ~/Documents');
      assert.equal(c.last().engine, 'iris-5b', 'IrisAI on Auto');
      // the quick search takes the lightest model, unless the message is file work
      assert.deepEqual(c.core.chatTier(true, { text: 'what is a kernel', attachments: 0, attachedChars: 0 }), { tier: 'iris-1b' });
      assert.deepEqual(c.core.chatTier(true, { text: 'rename Success to Victory', attachments: 0, attachedChars: 0 }), { tier: 'iris-5b' });
      // a tier chosen by hand is respected, with a flag that it calls tools poorly
      await c.core.switchModel('iris-1b');
      assert.deepEqual(c.core.chatTier(false, { text: 'delete the file report', attachments: 0, attachedChars: 0 }), { tier: 'iris-1b', weakTools: true });
    } finally {
      await c.end();
    }
  });
  it('tells a model in its system prompt to do the work, not to explain it', async () => {
    const c = await chatWith(1, { installed: ['iris-5b'] });
    try {
      const prompt = (c.chat as unknown as { systemPrompt(t: string): { content: string } }).systemPrompt('iris-5b').content;
      assert.match(prompt, /Never tell the user to type mv, cp, rm, ls/);
      assert.match(prompt, /list_files, read_file, write_file, move_file/);
    } finally {
      await c.end();
    }
  });
});

describe('tasks', () => {
  const day = (s: string) => new Date(`${s}T10:00:00`);
  const task = (over: Partial<TaskItem>): TaskItem => ({ id: 'x', title: 'T', notes: '', due: null, flagged: false, done: false, doneAt: 0, created: 1, fromNote: null, ...over });
  it('reads and checks due dates', () => {
    assert.deepEqual(parseDue('2026-12-05'), { day: '2026-12-05', time: null });
    assert.deepEqual(parseDue('2026-12-05T08:30'), { day: '2026-12-05', time: '08:30' });
    for (const bad of ['2026-02-31', '2026-13-01', '2026-12-05T24:00', '2026-12-05T08:60', 'tomorrow', '', null, undefined, '12/05/2026']) assert.equal(parseDue(bad as string), null, String(bad));
    assert.equal(normalizeDue(' 2026-12-05 '), '2026-12-05');
    assert.equal(normalizeDue('nope'), null);
    assert.equal(dayOf(day('2026-03-09')), '2026-03-09');
    assert.equal(dueDate('2026-12-05T08:30')!.getHours(), 8);
    assert.equal(dueDate('2026-12-05')!.getHours(), 23, 'a whole-day task is due at the end of the day');
  });
  it('sorts tasks into Today, Scheduled, Flagged, All and Done', () => {
    const now = day('2026-12-05');
    const list = [
      task({ id: 'late', due: '2026-12-01' }),
      task({ id: 'today', due: '2026-12-05' }),
      task({ id: 'soon', due: '2026-12-06T09:00', flagged: true }),
      task({ id: 'none' }),
      task({ id: 'star', flagged: true }),
      task({ id: 'done', due: '2026-12-05', done: true, doneAt: 5 }),
    ];
    const ids = (v: TaskView) => sortTasks(list.filter((t) => inView(t, v, now)), v).map((t) => t.id);
    assert.deepEqual(ids('today'), ['late', 'today'], 'overdue counts as today');
    assert.deepEqual(ids('scheduled'), ['late', 'today', 'soon']);
    assert.deepEqual(ids('flagged').sort(), ['soon', 'star']);
    assert.deepEqual(ids('all').length, 5);
    assert.deepEqual(ids('done'), ['done']);
    assert.deepEqual(counts(list, now), { today: 2, scheduled: 3, flagged: 2, all: 5, done: 1 });
    assert.equal(isOverdue(task({ due: '2026-12-05' }), now), false, 'due today is not overdue');
    assert.equal(isOverdue(task({ due: '2026-12-04' }), now), true);
    assert.equal(isOverdue(task({ due: '2026-12-04', done: true }), now), false);
  });
  it('takes the open checklist items out of a note', () => {
    const md = '# Trip\n\n- [ ] book hotel in Lisbon\n- [x] pay deposit\n* [ ] call Anna\nTODO: renew passport\ntodo: renew passport\nPendiente: comprar billetes\n  - [ ] nested item\n- [ ]\nnot a task\n';
    assert.deepEqual(extractTaskTitles(md), ['book hotel in Lisbon', 'call Anna', 'renew passport', 'comprar billetes', 'nested item']);
    assert.deepEqual(extractTaskTitles(''), []);
  });
  it('keeps tasks between runs, completes and removes them, and describes them for the graph', () => {
    const file = path.join(dir('tasks'), 'sub', 'tasks.json');
    let now = 1000;
    const s = new TaskStore(file, () => now);
    const a = s.add('  Call   Anna ', { due: '2026-12-05T09:00', flagged: true, fromNote: '/n/Trip.md' })!;
    assert.equal(a.title, 'Call Anna');
    assert.equal(s.add('   '), null);
    assert.equal(s.add('x', { due: 'someday' })!.due, null, 'an invalid date is no date');
    now = 2000;
    assert.equal(s.update(a.id, { done: true })!.doneAt, 2000);
    assert.equal(s.update(a.id, { done: false })!.doneAt, 0);
    assert.equal(s.update(a.id, { title: '   ' })!.title, 'Call Anna', 'an empty title is ignored');
    assert.equal(s.update('nope', { done: true }), null);
    s.update(a.id, { done: true, notes: 'ring twice' });
    const again = new TaskStore(file, () => now);
    assert.deepEqual(again.all().map((t) => [t.title, t.done, t.flagged, t.due, t.fromNote, t.notes]), [['Call Anna', true, true, '2026-12-05T09:00', '/n/Trip.md', 'ring twice'], ['x', false, false, null, null, '']]);
    const e = TaskStore.entity(again.get(a.id)!);
    assert.equal(e.kind, 'Task');
    assert.match(e.body, /ring twice/);
    assert.match(e.body, /due 2026-12-05T09:00/);
    assert.equal(again.clearDone().length, 1);
    assert.equal(again.all().length, 1);
    assert.equal(again.remove(again.all()[0]!.id), true);
    assert.equal(again.remove('nope'), false);
    writeFileSync(file, '{ not json');
    assert.deepEqual(new TaskStore(file).all(), [], 'a damaged file is an empty list, not a crash');
  });
});

describe('notes on disk', () => {
  it('only reaches .md files inside the notes folder, links followed', () => {
    const root = dir('notes-root');
    const outside = dir('notes-outside');
    writeFileSync(path.join(outside, 'secret.md'), 'no');
    writeFileSync(path.join(root, 'ok.md'), 'yes');
    symlinkSync(outside, path.join(root, 'link'));
    assert.equal(notePath(root, path.join(root, 'ok.md')), realpathSync(path.join(root, 'ok.md')));
    for (const bad of [path.join(root, 'ok.txt'), path.join(root, '..', 'x.md'), path.join(outside, 'secret.md'), path.join(root, 'link', 'secret.md'), 'ok.md', '', path.join(root, 'a\0.md')]) assert.equal(notePath(root, bad), null, bad);
  });
  it('makes safe, free file names and short previews', () => {
    assert.equal(fileNameFor('Trip / plan: v2?'), 'Trip plan v2');
    assert.equal(fileNameFor('../../etc/passwd'), 'etc passwd');
    assert.equal(fileNameFor('...'), 'Untitled');
    assert.equal(fileNameFor('x'.repeat(200)).length, 80);
    const d = dir('notes-names');
    assert.equal(freeName(d, 'Idea'), path.join(d, 'Idea.md'));
    writeFileSync(path.join(d, 'Idea.md'), '');
    assert.equal(freeName(d, 'Idea'), path.join(d, 'Idea 2.md'));
    assert.equal(previewOf('\n\n## **Big** `idea`\nmore'), 'Big idea');
    assert.equal(previewOf('- [ ] call Anna'), 'call Anna');
    assert.equal(previewOf(''), '');
  });
  it('lists notes newest first, saves atomically and indexes them', () => {
    const root = dir('notes-list');
    assert.equal(writeNote(path.join(root, 'old.md'), '# Old\nolder text'), true);
    assert.equal(writeNote(path.join(root, 'sub', 'new.md'), '# New\nflight to Lisbon'), true);
    writeFileSync(path.join(root, 'ignore.txt'), 'x');
    writeFileSync(path.join(root, '.hidden.md'), 'x');
    const t = new Date(Date.now() + 5000);
    utimesSync(path.join(root, 'sub', 'new.md'), t, t);
    const list = listNotes(root);
    assert.deepEqual(list.map((n) => n.name), ['new', 'old']);
    assert.equal(list[0]!.preview, 'New');
    assert.deepEqual(readdirSync(root).filter((n) => n.includes('lithe-save')), [], 'no half-written files left');
    assert.equal(writeNote(path.join(root, 'huge.md'), 'x'.repeat(2 * 1024 * 1024)), false);
    const g = new PersonalGraph(':memory:');
    for (const n of list) g.upsert(noteEntity(n.path, readFileSync(n.path, 'utf8'), n.updated));
    assert.deepEqual(g.search({ text: 'lisbon', app: 'notes' }).map((h) => h.entity.title), ['new']);
    g.close();
  });
});

describe('Monitor readings', () => {
  it('reads /proc/<pid>/stat even when the name holds spaces and parentheses', () => {
    const line = '1234 (Web Content (x)) S 1 1234 1234 0 -1 4194560 1000 0 0 0 150 50 0 0 20 0 7 0 100 1000000 2000 18446744073709551615';
    assert.deepEqual(parseStat(line), { name: 'Web Content (x)', ppid: 1, ticks: 200, threads: 7 });
    assert.equal(parseStat('garbage'), null);
    assert.deepEqual(parseStatus('Name:\tx\nUid:\t1000\t1000\t1000\t1000\nVmRSS:\t   2048 kB\n'), { rss: 2048 * 1024, uid: 1000 });
    assert.deepEqual(parseStatus('Name:\tkthreadd\n'), { rss: 0, uid: -1 });
    assert.equal(totalTicks('cpu  100 10 50 800 20 0 5 0 0 0\ncpu0 1 1 1 1'), 985);
    assert.equal(cpuPercent(50, 400, 4), 50, '50 of 400 ticks on 4 cores is half a core');
    assert.equal(cpuPercent(0, 400, 4), 0);
    assert.equal(cpuPercent(10, 0, 4), 0);
  });
  it('reads nvidia-smi: the card, its video memory and what each process holds', () => {
    const xml = `<?xml version="1.0"?><nvidia_smi_log><gpu id="00000000:01:00.0"><product_name>NVIDIA GeForce RTX 3070 Ti</product_name>
      <fb_memory_usage><total>8192 MiB</total><used>3071 MiB</used><free>5000 MiB</free></fb_memory_usage>
      <utilization><gpu_util>23 %</gpu_util></utilization><temperature><gpu_temp>51 C</gpu_temp></temperature>
      <processes><process_info><pid>2201</pid><type>C+G</type><process_name>/usr/lib/firefox-esr/firefox-esr</process_name><used_memory>920 MiB</used_memory></process_info>
      <process_info><pid>877</pid><type>G</type><used_memory>N/A</used_memory></process_info></processes></gpu></nvidia_smi_log>`;
    const { gpus, usage } = parseNvidiaXml(xml);
    assert.equal(gpus.length, 1);
    assert.deepEqual({ ...gpus[0]!, vramTotal: gpus[0]!.vramTotal / 1024 ** 2, vramUsed: gpus[0]!.vramUsed / 1024 ** 2 }, { name: 'NVIDIA GeForce RTX 3070 Ti', usage: 0.23, vramUsed: 3071, vramTotal: 8192, temp: 51 });
    assert.equal(usage.get(2201), 920 * 1024 ** 2);
    assert.equal(usage.has(877), false, '"N/A" is no number');
    assert.deepEqual(parseNvidiaXml('<nvidia_smi_log></nvidia_smi_log>').gpus, []);
  });
  it('reads failed services', () => {
    const out = '● cups.service loaded failed failed CUPS Scheduler\n● foo.service loaded failed failed Foo daemon, with words\n\n';
    assert.deepEqual(parseFailedUnits(out), [
      { name: 'cups.service', active: 'failed', sub: 'failed', description: 'CUPS Scheduler' },
      { name: 'foo.service', active: 'failed', sub: 'failed', description: 'Foo daemon, with words' },
    ]);
    assert.deepEqual(parseFailedUnits(''), []);
  });
  it('answers "which app is using my VRAM?" in the right order', () => {
    const p = (pid: number, name: string, cpu: number, mem: number, vram: number | null) => ({ pid, name, cpu, mem, user: 'a', vram, threads: 1 });
    const snap = { at: 1, fake: false, gpus: [], failedUnits: [], processes: [p(1, 'systemd', 0, 10 * 1024 ** 2, null), p(2, 'firefox', 20, 900 * 1024 ** 2, 800 * 1024 ** 2), p(3, 'llama-server', 1, 5000 * 1024 ** 2, 4900 * 1024 ** 2), p(4, 'code', 9, 600 * 1024 ** 2, null)] };
    assert.match(describeProcesses(snap, 'vram', 1)[0]!, /llama-server.*VRAM 4900 MB/);
    assert.match(describeProcesses(snap, 'memory', 1)[0]!, /llama-server/);
    assert.match(describeProcesses(snap, '', 1)[0]!, /firefox/);
    assert.deepEqual(describeProcesses(snap, 'cod').length, 1);
    assert.equal(describeProcesses(snap, 'nothing-like-this').length, 0);
  });
  it('lets a person end their own processes and never LitheOS itself or what it started', () => {
    const procs = [
      { pid: 1, ppid: 0, uid: 0 },
      { pid: 100, ppid: 1, uid: 1000 }, // LitheOS
      { pid: 101, ppid: 100, uid: 1000 }, // its GPU process
      { pid: 102, ppid: 101, uid: 1000 }, // deeper
      { pid: 200, ppid: 1, uid: 1000 }, // Firefox
      { pid: 201, ppid: 200, uid: 1000 }, // a tab
      { pid: 300, ppid: 1, uid: 0 }, // root's
    ];
    for (const pid of [200, 201]) assert.equal(mayEnd(pid, 1000, procs, 100), true, String(pid));
    for (const pid of [1, 100, 101, 102, 300, 999, 0, -5, 1.5, NaN]) assert.equal(mayEnd(pid, 1000, procs, 100), false, String(pid));
  });
});

describe('Preview', () => {
  it('knows what it can show', () => {
    assert.equal(kindOf('/a/photo.JPG').kind, 'image');
    assert.equal(kindOf('/a/doc.pdf').kind, 'pdf');
    assert.equal(kindOf('/a/notes.md').kind, 'markdown');
    assert.equal(kindOf('/a/run.sh').kind, 'text');
    assert.equal(kindOf('/a/Makefile').kind, 'text');
    assert.equal(kindOf('/a/song.flac').kind, 'audio');
    assert.equal(kindOf('/a/movie.webm').kind, 'video');
    assert.equal(kindOf('/a/archive.zip').kind, 'other');
  });
  it('describes a file, with its neighbours for the arrow keys', () => {
    const d = dir('preview');
    writeFileSync(path.join(d, 'a.png'), Buffer.from([137, 80]));
    writeFileSync(path.join(d, 'b.md'), '# Title\ntext');
    writeFileSync(path.join(d, 'c.zip'), 'x');
    writeFileSync(path.join(d, 'd.txt'), 'last');
    writeFileSync(path.join(d, 'bin.txt'), Buffer.from([65, 0, 66]));
    writeFileSync(path.join(d, '.hidden.png'), 'x');
    const b = describeFile(path.join(d, 'b.md'))!;
    assert.deepEqual({ kind: b.kind, text: b.text, size: b.size }, { kind: 'markdown', text: '# Title\ntext', size: 12 });
    assert.deepEqual(b.neighbours, { prev: path.join(d, 'a.png'), next: path.join(d, 'bin.txt') });
    assert.equal(describeFile(path.join(d, 'd.txt'))!.neighbours.next, null);
    assert.equal(describeFile(path.join(d, 'bin.txt'))!.kind, 'other', 'a text file with a NUL byte is not text');
    assert.equal(describeFile(d), null, 'a folder');
    assert.equal(describeFile(path.join(d, 'missing.txt')), null);
  });
  it('keeps only valid annotations, in range', () => {
    const good = { page: 2, kind: 'highlight', x: 0.1, y: 0.2, w: 0.3, h: 0.05, text: 'hi', color: '#ffd60a' };
    assert.deepEqual(cleanAnnotations([good, { ...good, kind: 'note', color: 'red', text: 'n'.repeat(2000) }]).map((a) => [a.kind, a.color, a.text.length]), [['highlight', '#ffd60a', 2], ['note', '#ffd60a', 1000]]);
    for (const bad of [{ ...good, page: 0 }, { ...good, page: 1.5 }, { ...good, kind: 'stamp' }, { ...good, x: 1.2 }, { ...good, w: -1 }, { ...good, h: NaN }, null, 'x']) assert.deepEqual(cleanAnnotations([bad]), [], JSON.stringify(bad));
    assert.deepEqual(cleanAnnotations('nope'), []);
    assert.equal(cleanAnnotations(Array.from({ length: 800 }, () => good)).length, 500);
  });
});

describe('the Store: catalogues and what can never be removed', () => {
  it('reads Debian applications from AppStream, skipping translations and what is not an app', () => {
    const xml = `<components version="0.16">
      <component type="desktop-application"><id>org.videolan.VLC</id><pkgname>vlc</pkgname><name>VLC</name><name xml:lang="es">VLC es</name>
        <summary>Multimedia player</summary><summary xml:lang="ca">Reproductor</summary>
        <categories><category>AudioVideo</category><category>Player</category></categories><keywords><keyword>video</keyword></keywords>
        <icon type="stock">vlc</icon></component>
      <component type="font"><id>fonts-x</id><name>A font</name></component>
      <component type="desktop-application"><id>org.gimp.GIMP</id><pkgname>gimp</pkgname><name>GIMP &amp; friends</name><summary>Image editor</summary></component>
      <component type="desktop-application"><id>no.name</id></component></components>`;
    const apps = parseAppstream(xml);
    assert.deepEqual(apps.map((a) => [a.id, a.pkg, a.name, a.summary]), [['org.videolan.VLC', 'vlc', 'VLC', 'Multimedia player'], ['org.gimp.GIMP', 'gimp', 'GIMP & friends', 'Image editor']]);
    assert.deepEqual(apps[0]!.categories, ['AudioVideo', 'Player']);
    assert.deepEqual(apps[0]!.keywords, ['video']);
    assert.equal(apps[0]!.icon, 'vlc');
  });
  it('reads installed packages, updates, Flatpaks and download sizes', () => {
    assert.deepEqual([...parseDpkgInstalled('vlc\t3.0.21-1\tii \ngimp\t2.10\trc \nbash\t5.2\tii ')], [['vlc', '3.0.21-1'], ['bash', '5.2']]);
    const up = parseUpgradable('Listing... Done\nvlc/stable 3.0.22-1 amd64 [upgradable from: 3.0.21-1]\nlithe-notes/now 0.6.0 all [upgradable from: 0.5.0]\n');
    assert.deepEqual([...up], [['vlc', { version: '3.0.22-1', from: '3.0.21-1' }], ['lithe-notes', { version: '0.6.0', from: '0.5.0' }]]);
    assert.deepEqual(parseFlatpak('io.freetubeapp.FreeTube\tFreeTube\tPrivate YouTube client\t0.23.0\nnot an id\tx\n', true), [{ id: 'io.freetubeapp.FreeTube', name: 'FreeTube', summary: 'Private YouTube client', version: '0.23.0' }]);
    assert.deepEqual(parseFlatpak('org.signal.Signal\tSignal\t7.0\n', false), [{ id: 'org.signal.Signal', name: 'Signal', summary: '', version: '7.0' }]);
    assert.equal(parseDownloadSize('Need to get 1,234 kB of archives.'), 1_234_000);
    assert.equal(parseDownloadSize('Need to get 52.4 MB/60 MB of archives.'), 52_400_000);
    assert.equal(parseDownloadSize('0 upgraded'), null);
  });
  it('merges AppStream folders, compressed or not, one entry per package', () => {
    const d = dir('appstream');
    const one = '<components><component type="desktop-application"><id>a.A</id><pkgname>a</pkgname><name>A</name></component></components>';
    const two = '<components><component type="desktop-application"><id>a.A2</id><pkgname>a</pkgname><name>A again</name></component><component type="desktop-application"><id>b.B</id><pkgname>b</pkgname><name>B</name></component></components>';
    writeFileSync(path.join(d, 'one.xml'), one);
    writeFileSync(path.join(d, 'two.xml.gz'), gzipSync(two));
    writeFileSync(path.join(d, 'broken.xml.gz'), 'not gzip');
    const apps = readAppstream([d, path.join(d, 'missing')]);
    assert.deepEqual(apps.map((a) => a.name).sort(), ['A', 'B']);
  });
  it('protects the desktop and what it runs on, whatever name or prefix', () => {
    for (const pkg of ['lithe-shell', 'lithe-settings', 'lithe-store', 'lithe-files', 'lithe-terminal', 'lithe-iris', 'lithe-runtime', 'xorg', 'openbox', 'network-manager', 'pipewire', 'xserver-xorg-video-intel', 'linux-image-6.12.0-amd64', 'systemd-resolved', 'pipewire-pulse']) assert.equal(isProtectedPackage(pkg), true, pkg);
    for (const pkg of ['lithe-notes', 'lithe-tasks', 'lithe-monitor', 'lithe-preview', 'vlc', 'gimp', 'org.gimp.GIMP']) assert.equal(isProtectedPackage(pkg), false, pkg);
    for (const a of NATIVE_APPS.filter((n) => n.core)) assert.equal(isProtectedPackage(a.packageName), true, `${a.packageName} is core`);
    assert.equal(nativeByPackage('lithe-notes')?.id, 'notes');
    assert.deepEqual(NATIVE_APPS.filter((n) => !n.core && !n.planned).map((n) => n.id), ['notes', 'tasks', 'monitor', 'preview']);
    assert.ok(NATIVE_APPS.filter((n) => n.planned).length >= 10, 'the rest of the suite is listed as coming');
  });
  it('accepts only names that can not be read as options or paths', () => {
    for (const ok of ['vlc', 'lithe-notes', 'libreoffice-writer', 'g++', 'python3.12', 'libc6']) assert.equal(validPackageName(ok, 'apt'), true, ok);
    for (const bad of ['', '-y', '--force-yes', 'a b', 'a;b', '../x', 'VLC', 'a'.repeat(200), '.hidden', 'a\nb']) assert.equal(validPackageName(bad, 'apt'), false, JSON.stringify(bad));
    assert.equal(validPackageName('org.gimp.GIMP', 'flatpak'), true);
    for (const bad of ['', '-x', 'a b', 'a/b', '../x']) assert.equal(validPackageName(bad, 'flatpak'), false, bad);
  });
  it('gives every native app its graph namespace and every namespace its intents', () => {
    for (const a of NATIVE_APPS.filter((n) => n.graph)) assert.ok((GRAPH_APPS as readonly string[]).includes(a.graph!), a.id);
    for (const app of GRAPH_APPS) assert.ok(APP_INTENTS[app].length > 0, app);
    assert.deepEqual(settingsDefaults().iris.apps, DEFAULT_APP_ACCESS);
    assert.equal(DEFAULT_APP_ACCESS.notes, 'ask', 'a newly installed app starts on Ask');
    const patched = SETTINGS.merge(settingsDefaults(), { iris: { apps: { notes: 'allow', tasks: 'bogus', nope: 'allow' } } }) as ReturnType<typeof settingsDefaults>;
    assert.equal(patched.iris.apps.notes, 'allow');
    assert.equal(patched.iris.apps.tasks, 'ask', 'an invalid choice keeps the old one');
    assert.equal((patched.iris.apps as Record<string, string>).nope, undefined);
  });
});
