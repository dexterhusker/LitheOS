// A stand-in for llama-server in scripts/test-iris.sh: the same flags, health check, API key
// and answers, and no model. It notes how it was started in $FAKE_LLAMA_LOG.
import { appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';

const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const alias = flag('--alias');
const key = process.env.LLAMA_API_KEY;
const note = (what, extra = {}) => process.env.FAKE_LLAMA_LOG && appendFileSync(process.env.FAKE_LLAMA_LOG, `${JSON.stringify({ what, alias, pid: process.pid, ...extra })}\n`);

note('start', { args, keyInArgs: args.some((a) => key && a.includes(key)), preload: process.env.LD_PRELOAD ?? null });
if (readFileSync(flag('--model'), 'utf8').startsWith('broken')) process.exit(1);

const readyAt = Date.now() + Number(process.env.FAKE_LLAMA_LOAD_MS ?? 150);
http
  .createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(Date.now() >= readyAt ? 200 : 503).end('{}');
      return;
    }
    if (req.headers.authorization !== `Bearer ${key}`) return void res.writeHead(401).end('{}');
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const j = JSON.parse(body || '{}');
      note('request', { path: req.url, model: j.model, max_tokens: j.max_tokens });
      if (j.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: one\n\n');
        setTimeout(() => res.end('data: [DONE]\n\n'), 60);
        return;
      }
      setTimeout(
        () => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ model: alias, asked: j.model }));
        },
        j.slow ? 600 : 0
      );
    });
  })
  .listen(Number(flag('--port')), flag('--host'));

process.on('SIGTERM', () => {
  note('stop');
  process.exit(0);
});
