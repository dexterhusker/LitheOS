// Stand-in for the native `usocket` module that dbus-next optionally loads for Unix sockets.
// Node's own sockets handle both path and abstract ("\0name") Unix sockets on Linux, so no
// native module is needed (LitheOS ships without node_modules). Bundled in by
// scripts/build-system.mjs.
const net = require('node:net');

class USocket extends net.Socket {
  constructor(opts) {
    super();
    this.connect(opts.path);
  }
}

module.exports = { USocket };
