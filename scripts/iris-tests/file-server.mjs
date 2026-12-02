// A small file server with Range support for scripts/test-iris.sh (the installer's download).
//   node file-server.mjs DIR PORTFILE
// /cut/<name> sends only half of the file and then drops the connection, once.
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dir, portFile] = process.argv.slice(2);
const cut = new Set();
const server = http.createServer((req, res) => {
  const name = path.basename(req.url);
  const file = path.join(dir, name);
  let size;
  try {
    size = statSync(file).size;
  } catch {
    return void res.writeHead(404).end();
  }
  const start = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
  console.log(req.url, 'from', start);
  res.writeHead(start ? 206 : 200, { 'content-length': size - start, ...(start ? { 'content-range': `bytes ${start}-${size - 1}/${size}` } : {}) });
  if (req.url.startsWith('/cut/') && !cut.has(name)) {
    cut.add(name);
    createReadStream(file, { start, end: Math.floor(size / 2) - 1 }).on('end', () => setTimeout(() => res.destroy(), 100)).pipe(res, { end: false });
    return;
  }
  createReadStream(file, { start }).pipe(res);
});
server.listen(0, '127.0.0.1', () => writeFileSync(portFile, String(server.address().port)));
