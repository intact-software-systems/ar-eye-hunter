// TCP round robin over the three API processes; a process that refuses is skipped. Port 28100+seat carries that seat's WebSocket.
// GET 28099/bar/<seat>: that seat gets no new connection. GET 28099/freeze/<seat>: nothing passes on that seat's WebSocket any more and the API is not told. GET 28099/map: which API process each seat is on.
import net from 'node:net'; import http from 'node:http'; let n = 0; const B = [28081, 28082, 28083], open = new Set(), frozen = new Set();
const serve = (port) => net.createServer((c) => { const x = { port, frozen: false, c }; open.add(x); c.on('error', () => {}); let k = 0; const start = n++;
  const go = () => { if (k === B.length) { open.delete(x); return c.destroy(); } const to = (start + k++) % 3, s = net.connect(B[to], '127.0.0.1'); x.s = s; let up = false;
    s.once('connect', () => { up = true; x.api = to + 1; c.on('data', (d) => x.frozen || s.write(d)); c.on('end', () => x.frozen || s.end()); s.on('data', (d) => x.frozen || c.write(d)); s.on('end', () => x.frozen || c.end()); });
    s.on('error', () => up ? c.destroy() : go()); s.on('close', () => { if (up) { open.delete(x); c.destroy(); } }); c.on('close', () => x.frozen || s.destroy()); };
  if (frozen.has(port)) return c.destroy(); go(); }).listen(port, '127.0.0.1');
serve(28080); for (let i = 0; i < 40; i++) serve(28100 + i);
http.createServer((q, r) => { const [, what, i] = q.url.split('/'); if (what === 'map') return r.end(JSON.stringify(Object.fromEntries([...open].filter((x) => x.port >= 28100 && x.api).map((x) => [x.port - 28100, x.api]))));
  const p = 28100 + Number(i); frozen.add(p); if (what === 'bar') return r.end('1'); let k = 0; for (const x of open) if (x.port === p) { x.frozen = true; k++; } r.end(String(k)); }).listen(28099, '127.0.0.1');
