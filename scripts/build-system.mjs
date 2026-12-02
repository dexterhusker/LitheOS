// Bundles the Electron main process and preload (system/) into dist-system/.
//   node scripts/build-system.mjs           one build
//   node scripts/build-system.mjs --watch   rebuild on every change (used by dev-vm.sh)
import { readFileSync } from 'node:fs';
import { context } from 'esbuild';
import { settingsPanels } from './settings-panels.mjs';

// Settings' root helper, also built into the system code: systems installed before it was in
// the ISO (and dev mode in the VM) run this copy (system/services/admin/helper.ts).
const SBIN = 'distro/live-build/config/includes.chroot/usr/local/sbin';
// (LF whatever the editor saved: bash can't run CRLF scripts)
const script = (name) => readFileSync(`${SBIN}/${name}`, 'utf8').replace(/\r\n/g, '\n');
const ADMIN_HELPER = script('lithe-admin');
// the security levels' root helper, built in for the same reasons (and run in test mode by
// the development fake)
const SECURITY_HELPER = script('lithe-security');

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  // dbus-next optionally loads the native `usocket`; Node's sockets do the same job.
  alias: { usocket: './system/shims/usocket.cjs' },
  sourcemap: true,
  define: {
    __LITHE_ADMIN_HELPER__: JSON.stringify(ADMIN_HELPER),
    __LITHE_SECURITY_HELPER__: JSON.stringify(SECURITY_HELPER),
    // Settings' search entries, for Iris Pulse
    __LITHE_SETTINGS_PANELS__: JSON.stringify(settingsPanels()),
  },
  logLevel: 'info',
};

const contexts = await Promise.all([
  context({ ...common, entryPoints: ['system/main.ts'], outfile: 'dist-system/main.cjs' }),
  context({ ...common, entryPoints: ['system/preload.ts'], outfile: 'dist-system/preload.cjs' }),
]);

if (process.argv.includes('--watch')) {
  await Promise.all(contexts.map((c) => c.watch()));
} else {
  await Promise.all(contexts.map((c) => c.rebuild()));
  await Promise.all(contexts.map((c) => c.dispose()));
}
