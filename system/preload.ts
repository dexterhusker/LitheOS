import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';
import type { DialogAnswer, LitheAPI, Settings, Topic } from '../shared/ipc';

/**
 * window.lithe: the only way a page talks to the system. Channel names must match system/
 * (system/hub.ts for topics; each service for its own channels).
 */

function topic<T>(name: string): Topic<T> {
  return {
    get: () => ipcRenderer.invoke(`lithe:${name}:get`),
    subscribe(cb) {
      const listener = (_e: IpcRendererEvent, value: T) => cb(value);
      ipcRenderer.on(`lithe:${name}`, listener);
      ipcRenderer.send(`lithe:${name}:sub`); // answered with the current value
      return () => {
        ipcRenderer.removeListener(`lithe:${name}`, listener);
      };
    },
  };
}

/** Listens to a channel main sends to this window only; returns the unsubscribe function. */
function listen<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as A));
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const send = (channel: string, ...args: unknown[]) => ipcRenderer.send(`lithe:${channel}`, ...args);

/**
 * Pages are zoomed by the UI scale (system/scale.ts) and measure in their own units; the
 * system works in screen pixels. Every size or position a page sends goes through these.
 */
const zoom = () => webFrame.getZoomFactor() || 1;
const scaled = (n: unknown) => (typeof n === 'number' ? n * zoom() : n);
function scaledRect<T>(r: T): T {
  if (!r || typeof r !== 'object') return r;
  const o = { ...(r as Record<string, unknown>) };
  for (const k of ['x', 'y', 'width', 'height']) if (k in o) o[k] = scaled(o[k]);
  return o as T;
}
const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(`lithe:${channel}`, ...args) as Promise<T>;

const api: LitheAPI = {
  platform: process.platform,
  isDesktopSession: process.platform === 'linux' && !!process.env.DISPLAY,
  compositing: process.argv.includes('--lithe-compositor'),
  initialSettings: ipcRenderer.sendSync('lithe:settings:sync') as Settings,
  version: '0.3.0',

  settings: { ...topic('settings'), set: (patch) => send('settings:set', patch) },
  display: topic('display'),
  wallpaper: topic('wallpaper'),
  recentWallpapers: topic('wallpaper:recent'),

  apps: { ...topic('apps'), launch: (id, files, newWindow) => invoke('apps:launch', id, files ?? [], !!newWindow) },

  windows: {
    ...topic('windows'),
    toggleApp: (id) => invoke('windows:toggleApp', id),
    toggleClass: (cls) => send('windows:toggleClass', cls),
    closeApp: (key) => send('windows:closeApp', key),
    focus: (id) => send('windows:focus', id),
    minimise: (id) => send('windows:minimise', id),
    close: (id) => send('windows:close', id),
    desktopClicked: () => send('windows:desktopClicked'),
    forceQuit: (key) => send('windows:forceQuit', key),
  },

  dock: {
    pin: (id) => send('dock:pin', id),
    unpin: (id) => send('dock:unpin', id),
    setHover: (hover) => send('dock:setHover', hover),
    setRestSize: (size) => send('dock:setRestSize', scaled(size)),
    hidden: topic('dock:hidden'),
    preview: (key, rect) => send('dock:preview', key ?? null, rect ? scaledRect(rect) : null),
    previews: topic('dock:previews'),
    previewHover: (hover) => send('previews:hover', hover),
    previewActivate: (id) => send('previews:activate', id),
    previewClose: (id) => send('previews:close', id),
  },

  network: {
    ...topic('network'),
    setWifiEnabled: (on) => send('network:setWifiEnabled', on),
    scan: () => send('network:scan'),
    connect: (ssid, password) => invoke('network:connect', ssid, password ?? null),
    disconnect: () => send('network:disconnect'),
    forget: (ssid) => send('network:forget', ssid),
    details: () => invoke('network:details'),
    profiles: topic('network:profiles'),
    getSettings: (uuid) => invoke('netp:get', uuid),
    updateSettings: (uuid, patch) => invoke('netp:update', uuid, patch),
    forgetProfile: (uuid) => invoke('netp:forget', uuid),
    setActive: (uuid, on) => invoke('netp:setActive', uuid, on),
    connectHidden: (ssid, pw) => invoke('netp:hidden', ssid, pw),
    importVpn: () => invoke('netp:importVpn'),
    hotspot: (on, ssid, pw, band) => invoke('netp:hotspot', on, ssid ?? '', pw ?? '', band ?? '2.4'),
  },

  audio: {
    ...topic('audio'),
    setVolume: (v) => send('audio:setVolume', v),
    setMuted: (m) => send('audio:setMuted', m),
    setOutput: (id) => send('audio:setOutput', id),
  },

  bluetooth: {
    ...topic('bluetooth'),
    setPowered: (on) => send('bluetooth:setPowered', on),
    connect: (id) => invoke('bluetooth:connect', id),
    disconnect: (id) => invoke('bluetooth:disconnect', id),
    setDiscovering: (on) => send('bluetooth:setDiscovering', on),
    pair: (id) => invoke('bluetooth:pair', id),
    remove: (id) => invoke('bluetooth:remove', id),
    setName: (name) => invoke('bluetooth:setName', name),
    audio: (address) => invoke('bluetooth:audio', address),
    setAudioProfile: (card, profile) => invoke('bluetooth:setAudioProfile', card, profile),
  },

  power: {
    ...topic('power'),
    setBrightness: (v) => send('power:setBrightness', v),
    shutdown: () => send('power:shutdown'),
    restart: () => send('power:restart'),
    suspend: () => send('power:suspend'),
    details: topic('power:details'),
    setProfile: (name) => invoke('power:setProfile', name),
    setChargeLimit: (v) => invoke('power:setChargeLimit', v),
    hibernate: () => invoke('power:hibernate'),
  },

  notifications: {
    ...topic('notifications'),
    dismiss: (id) => send('notifications:dismiss', id),
    invoke: (id, key) => send('notifications:invoke', id, key),
    hold: (on) => send('notifications:hold', on),
  },

  desktop: {
    ...topic('desktop'),
    open: (name) => invoke('desktop:open', name),
    trustAndOpen: (name) => send('desktop:trustAndOpen', name),
    rename: (name, next) => invoke('desktop:rename', name, next),
    trash: (names) => invoke('desktop:trash', names),
    move: (moves) => send('desktop:move', moves),
    moveInto: (names, folder) => invoke('desktop:moveInto', names, folder),
    newFolder: (col, row) => invoke('desktop:newFolder', col, row),
    info: (name) => invoke('desktop:info', name),
    createShortcut: (appId) => invoke('desktop:createShortcut', appId),
    chooseWallpaper: () => send('desktop:chooseWallpaper'),
    chooseSlideshowFolder: () => invoke('wallpaper:chooseFolder'),
    nextWallpaper: () => invoke('wallpaper:next'),
    chooseLockPicture: () => invoke('wallpaper:chooseLockPicture'),
  },

  shell: {
    toggle: (popup, anchor) => send('shell:toggle', popup, anchor ? scaledRect(anchor) : anchor),
    close: () => send('shell:close'),
    open: topic('shell:open'),
    menu: (req) => invoke('shell:menu', { ...req, anchor: scaledRect(req.anchor) }),
    dialog: async (req) => (await invoke<DialogAnswer>('shell:dialog', req)) === true,
    choose: async (req) => {
      const a = await invoke<DialogAnswer>('shell:dialog', { ...req, kind: 'choice' });
      return typeof a === 'string' ? a : null;
    },
    setSize: (size) => send('shell:setSize', scaledRect(size)),
    tip: (text, rect, placement) => send('shell:tip', text ?? null, rect ? scaledRect(rect) : null, placement ?? 'below'),
    tipText: topic('shell:tip'),
    wmColors: (colors) => send('wm:colors', colors),
    onShown: (cb) => listen('lithe:shell:shown', cb),
    menuRequest: topic('shell:menuRequest'),
    dialogRequest: topic('shell:dialogRequest'),
    answer: (value) => send('shell:answer', value),
  },

  frame: {
    state: {
      get: () => ipcRenderer.invoke('lithe:frame:state:get'),
      subscribe: (cb) => {
        const off = listen('lithe:frame:state', cb);
        send('frame:state:sub');
        return off;
      },
    },
    minimize: () => send('frame:minimize'),
    toggleMaximize: () => send('frame:toggleMaximize'),
    toggleFullScreen: () => send('frame:toggleFullScreen'),
    close: () => send('frame:close'),
    setEdited: (edited) => send('frame:edited', edited === true),
    drag: (phase, handle, x, y) => send('frame:drag', phase, handle, x, y),
    onOpen: (cb) => {
      const off = listen<[string[]]>('lithe:frame:open', cb);
      send('frame:open:ready');
      return off;
    },
  },

  clipboard: {
    readText: () => invoke('clipboard:readText'),
    writeText: (text) => send('clipboard:writeText', text),
    readFiles: () => invoke('clipboard:readFiles'),
    writeFiles: (paths, cut) => send('clipboard:writeFiles', paths, cut),
  },

  files: {
    places: topic('files:places'),
    list: (path, showHidden) => invoke('files:list', path, showHidden),
    watch: (path, cb) => {
      const off = listen<[string]>('lithe:files:changed', (changed) => {
        if (changed === path) cb();
      });
      send('files:watch', path);
      return () => {
        off();
        send('files:unwatch', path);
      };
    },
    open: (path) => invoke('files:open', path),
    openWith: (path, appId) => invoke('files:openWith', path, appId),
    appsFor: (path) => invoke('files:appsFor', path),
    copy: (paths, dest) => invoke('files:copy', paths, dest),
    move: (paths, dest) => invoke('files:move', paths, dest),
    rename: (path, name) => invoke('files:rename', path, name),
    newFolder: (dir) => invoke('files:newFolder', dir),
    trash: (paths) => invoke('files:trash', paths),
    restore: (paths) => invoke('files:restore', paths),
    deleteForever: (paths) => invoke('files:deleteForever', paths),
    emptyTrash: () => invoke('files:emptyTrash'),
    info: (path) => invoke('files:info', path),
    search: (dir, q) => invoke('files:search', dir, q),
    mount: (id) => invoke('files:mount', id),
    unmount: (id) => invoke('files:unmount', id),
  },

  system: {
    restartShell: () => send('system:restartShell'),
    info: () => invoke('system:info'),
    keyboardLayouts: () => invoke('system:keyboardLayouts'),
    timeZone: topic('system:timeZone'),
    setTimeZone: (zone) => invoke('system:setTimeZone', zone),
  },

  graphics: {
    ...topic('graphics'),
    refresh: () => invoke('graphics:refresh'),
    installNvidia: () => invoke('graphics:installNvidia'),
    installGuestTools: () => invoke('graphics:installGuestTools'),
    startGuestTools: () => send('graphics:startGuestTools'),
    live: topic('graphics:live'),
    hold: (on) => send('graphics:hold', on),
    setPowerLevel: (file, level) => invoke('graphics:setPowerLevel', file, level),
    gpuMode: () => invoke('graphics:gpuMode'),
    setGpuMode: (mode) => invoke('graphics:setGpuMode', mode),
  },

  account: {
    ...topic('account'),
    setRealName: (name) => invoke('account:setRealName', name),
    choosePicture: () => invoke('account:choosePicture'),
    changePassword: (current, next) => invoke('account:changePassword', current, next),
  },

  packages: {
    describe: (ids) => invoke('packages:describe', ids),
    preview: (id) => invoke('packages:preview', id),
    uninstall: (id) => invoke('packages:uninstall', id),
    defaults: topic('packages:defaults'),
    setDefault: (kind, id) => invoke('packages:setDefault', kind, id),
    clearData: (id, what) => invoke('packages:clearData', id, what),
    mimeDefault: (mime) => invoke('packages:mimeDefault', mime),
    setMimeDefault: (mime, id) => invoke('packages:setMimeDefault', mime, id),
  },

  editor: {
    openDialog: () => invoke('editor:openDialog'),
    read: (path) => invoke('editor:read', path),
    save: (path, text) => invoke('editor:save', path, text),
    saveAs: (text, name) => invoke('editor:saveAs', text, name),
  },

  installer: {
    probe: () => invoke('installer:probe'),
    install: (plan) => invoke('installer:install', plan),
    progress: topic('installer:progress'),
  },

  lock: {
    ...topic('lock'),
    lock: () => send('lock:lock'),
    unlock: (password) => invoke('lock:unlock', password),
  },

  picker: {
    request: () => invoke('picker:request'),
    answer: (paths) => send('picker:answer', paths),
    drag: (phase) => send('picker:drag', phase),
  },

  pty: {
    create: (cols, rows) => invoke('pty:create', cols, rows),
    write: (id, data) => send('pty:write', id, data),
    resize: (id, cols, rows) => send('pty:resize', id, cols, rows),
    kill: (id) => send('pty:kill', id),
    onData: (cb) => listen<[number, string]>('lithe:pty:data', cb),
    onExit: (cb) => listen<[number]>('lithe:pty:exit', cb),
  },

  features: {
    ...topic('features'),
    install: (id) => invoke('features:install', id),
  },
  adminJob: topic('admin:job'),
  firewall: {
    ...topic('firewall'),
    loadRules: () => invoke('firewall:rules'),
    apply: (actions) => invoke('firewall:batch', actions),
  },
  security: {
    ...topic('security'),
    setLevel: (level) => invoke('security:setLevel', level),
    setCamera: (allowed) => invoke('security:setCamera', allowed),
    setUsbAsk: (on) => invoke('security:setUsbAsk', on),
    usbDecision: (id, what) => invoke('security:usb', id, what),
    allowOut: (action, spec) => invoke('security:allowOut', action, spec),
    unlock: () => invoke('security:unlock'),
    relock: () => invoke('security:relock'),
  },
  users: {
    ...topic('users'),
    refresh: () => invoke('users:refresh'),
    add: (name, realName, pw, admin) => invoke('users:add', name, realName, pw, admin),
    remove: (name) => invoke('users:remove', name),
    setAdmin: (name, admin) => invoke('users:setAdmin', name, admin),
  },
  ntp: {
    ...topic('time:ntp'),
    set: (on) => invoke('time:setNtp', on),
  },
  keys: {
    ...topic('keys'),
    refresh: () => invoke('keys:refresh'),
    newSsh: () => invoke('keys:newSsh'),
    copySsh: (f) => invoke('keys:copySsh', f),
  },
  startup: {
    ...topic('startup'),
    setEnabled: (id, on) => invoke('startup:setEnabled', id, on),
    setDelay: (id, s) => invoke('startup:setDelay', id, s),
    add: (name, cmd, appId) => invoke('startup:add', name, cmd, appId ?? null),
    remove: (id) => invoke('startup:remove', id),
  },
  sources: {
    ...topic('sources'),
    set: (which, on) => invoke('sources:set', which, on),
  },
  updates: {
    ...topic('updates'),
    check: () => invoke('updates:check'),
    installAll: () => invoke('updates:install'),
  },
  litheUpdate: {
    ...topic("litheupdate"),
    refresh: () => invoke("litheupdate:refresh"),
    check: () => invoke("litheupdate:check"),
    install: (commit) => invoke("litheupdate:install", commit ?? null),
    setRepo: (patch) => invoke("litheupdate:set-repo", patch),
    restart: () => send("litheupdate:restart"),
  },
  snapshots: {
    ...topic('snapshots'),
    load: () => invoke('snapshots:list'),
    create: (c) => invoke('snapshots:create', c),
    remove: (n) => invoke('snapshots:delete', n),
    restore: (n) => invoke('snapshots:restore', n),
    setSchedule: (s) => invoke('snapshots:schedule', s),
  },
  printers: {
    ...topic('printers'),
    refresh: () => invoke('printers:refresh'),
    discover: () => invoke('printers:discover'),
    add: (uri, name) => invoke('printers:add', uri, name),
    remove: (name) => invoke('printers:remove', name),
    setDefault: (name) => invoke('printers:setDefault', name),
    testPage: (name) => invoke('printers:test', name),
    cancelJob: (id) => invoke('printers:cancel', id),
    openScanner: () => invoke('printers:openScanner'),
  },
  diagnostics: {
    journal: () => invoke('diag:journal'),
    copyReport: () => invoke('diag:copyReport'),
    resetSettings: () => invoke('diag:reset'),
  },
  gaming: {
    ...topic('gaming'),
    runChecks: () => invoke('gaming:checks'),
    enableMultiarch: () => invoke('gaming:enableMultiarch'),
  },
  switcher: {
    ...topic('switcher'),
    commit: (i) => send('switcher:commit', i ?? null),
    cancel: () => send('switcher:cancel'),
    step: (by) => send('switcher:step', by),
  },
  storage: {
    ...topic('storage'),
    analyse: (force) => invoke('storage:analyse', force === true),
    clean: () => invoke('storage:clean'),
    setSwappiness: (v) => invoke('storage:setSwappiness', v),
    setZram: (v) => invoke('storage:setZram', v),
    refresh: () => invoke('storage:refresh'),
  },
  sound: {
    ...topic('sound'),
    setInput: (name) => invoke('sound:setInput', name),
    setInputVolume: (v) => invoke('sound:setInputVolume', v),
    setInputMuted: (m) => invoke('sound:setInputMuted', m),
    setBalance: (b) => invoke('sound:setBalance', b),
    setStream: (index, patch) => invoke('sound:setStream', index, patch),
    test: (ch) => invoke('sound:test', ch),
    meter: (on) => send('sound:meter', on),
  },
  monitors: {
    ...topic('monitors'),
    apply: (layout) => invoke('monitors:apply', layout),
    identify: () => send('monitors:identify'),
    setDdcBrightness: (id, value) => invoke('monitors:ddc', id, value),
    setVrr: (on) => invoke('monitors:vrr', on),
    loadIcc: (name) => invoke('monitors:loadIcc', name),
    clearIcc: (name) => invoke('monitors:clearIcc', name),
  },
  media: {
    ...topic('media'),
    command: (what) => invoke('media:command', what),
  },
  lockPicture: topic('wallpaper:lock'),
  monitor: {
    ...topic('monitor'),
    hold: (v) => send('monitor:hold', v),
  },
  input: {
    ...topic('input'),
    setLayout: (i) => invoke('input:setLayout', i),
    setKbdBacklight: (v) => invoke('input:setKbdBacklight', v),
  },
  look: {
    choices: () => invoke('look:choices'),
  },
  iris: {
    ...topic('iris'),
    routeFast: (text, dryRun, source) => invoke('iris:route-fast', text, dryRun === true, source ?? null),
    listModels: () => invoke('iris:list-models'),
    switchModel: (tier) => invoke('iris:switch-model', tier),
    unload: () => invoke('iris:unload'),
    downloadTier: (tier, action) => invoke('iris:download-tier', tier, action ?? 'start'),
    deleteTier: (tier) => invoke('iris:delete-tier', tier),
    executeTool: (call, engine) => invoke('iris:execute-tool', call, engine ?? 'iris-pulse'),
    vramHandoff: (action) => invoke('iris:vram-handoff', action),
    audit: (limit) => invoke('iris:audit', limit ?? 50),
    writeContinueConfig: (overwrite) => invoke('iris:continue-config', overwrite === true),
    setPermissions: (patch) => invoke('iris:set-permissions', patch),
    answerCard: (card, decision) => invoke('iris:execute-tool', null, null, { card, decision }),
    chat: {
      ...topic('iris:chat'),
      send: (text) => invoke('iris:chat-send', text),
      stop: () => invoke('iris:chat-stop'),
      new: () => invoke('iris:chat-new'),
      open: (id) => invoke('iris:chat-open', id),
      remove: (id) => invoke('iris:chat-remove', id),
      attach: (kind) => invoke('iris:attach', kind),
      detach: (id) => invoke('iris:detach', id),
    },
    quick: {
      ...topic('iris:quick'),
      ask: (text) => invoke('iris:quick-ask', text),
      stop: () => invoke('iris:quick-stop'),
      clear: () => invoke('iris:quick-clear'),
      promote: () => invoke('iris:quick-promote'),
    },
    voice: {
      ...topic('iris:voice'),
      talk: (action) => invoke('iris:talk', action),
    },
    spotlight: topic('spotlight:request'),
    sendToVsCode: (language, content) => invoke('iris:artifact', language, content),
  },
  graph: {
    apps: topic('graph:apps'),
    search: (text, limit) => invoke('graph:search', text, limit),
    report: (r) => send('graph:report', r),
    intent: (req) => invoke('iris:execute-tool', { tool: 'app.intent', ...req }, 'iris-pulse'),
  },
  notes: {
    ...topic('notes'),
    dir: () => invoke('notes:dir'),
    read: (p) => invoke('notes:read', p),
    write: (p, text) => invoke('notes:write', p, text),
    create: (title, text) => invoke('notes:create', title ?? '', text ?? ''),
    rename: (p, title) => invoke('notes:rename', p, title),
    remove: (p) => invoke('notes:remove', p),
    toTasks: (p) => invoke('notes:to-tasks', p),
  },
  tasks: {
    ...topic('tasks'),
    add: (title, options) => invoke('tasks:add', title, options ?? {}),
    update: (id, patch) => invoke('tasks:update', id, patch),
    remove: (id) => invoke('tasks:remove', id),
    clearDone: () => invoke('tasks:clear-done'),
  },
  activity: {
    ...topic('activity'),
    snapshot: () => invoke('activity:snapshot'),
    hold: (on) => send('activity:hold', on),
    end: (pid, force) => invoke('activity:end', pid, force),
  },
  preview: {
    describe: (p) => invoke('preview:describe', p),
    bytes: (p) => invoke('preview:bytes', p),
    index: (p, text) => invoke('preview:index', p, text),
    annotations: (p) => invoke('preview:annotations', p),
    saveAnnotations: (p, list) => invoke('preview:save-annotations', p, list),
  },
  store: {
    ...topic('store'),
    list: (refresh) => invoke('store:list', refresh === true),
    search: (query, filters) => invoke('store:search', query, filters ?? {}),
    install: (pkg, source) => invoke('store:install', pkg, source),
    remove: (pkg, source, purge) => invoke('store:remove', pkg, source, purge),
    updateAll: () => invoke('store:update-all'),
    installBundle: (edition) => invoke('store:install-bundle', edition),
    dismiss: (id) => invoke('store:dismiss', id),
  },
  edition: {
    ...topic('edition'),
    finish: () => invoke('edition:finish'),
  },
};

contextBridge.exposeInMainWorld('lithe', api);
