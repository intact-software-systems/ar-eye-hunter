import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
const e = process.env as Record<string, string>;
const OUT = e.OUT;
const { chromium } = createRequire(path.resolve(e.TREE) + '/node_modules/x.js')('playwright-core');
const [room, page, K, sec] = e.REPLAY.split(':');
const js = fs.readFileSync(`${OUT}/web-${path.basename(e.TREE)}.js`);
const srv = http.createServer((q, r) => {
    if (q.url === '/w.js') {
        r.setHeader('content-type', 'text/javascript');
        r.end(js);
    }
    else {
        r.setHeader('content-type', 'text/html');
        r.end('<!doctype html><script type=module src=/w.js></script>');
    }
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const b = await chromium.launch(e.CHROMIUM ? { executablePath: e.CHROMIUM } : {});
const p = await b.newPage();
const errs = new Map();
p.on('console', (m) => {
    const t = m.text().slice(0, 160);
    errs.set(t.slice(0, 60), (errs.get(t.slice(0, 60)) ?? 0) + 1);
});
p.on('pageerror', (x) => console.log('PAGEERROR', String(x).slice(0, 300)));
await p.goto(`http://localhost:${srv.address().port}/`);
await p.waitForFunction('globalThis.replay');
const cdp = await p.context().newCDPSession(p);
await cdp.send('Performance.enable');
const task = async () =>
    Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
let m0: any, m1: any;
await p.exposeFunction('__start', async () => {
    m0 = await task();
    if (e.PROF) {
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
        await cdp.send('Profiler.start');
    }
});
await p.exposeFunction('__stop', async () => {
    m1 = await task();
    if (e.PROF) {
        fs.writeFileSync(`${OUT}/${e.PROF}.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile));
    }
});
const out = await p.evaluate(
    (c: any) => globalThis.replay({ ...c, onStart: () => globalThis.__start(), onStop: () => globalThis.__stop() }),
    {
        room,
        page,
        K: +K,
        S: +sec,
        stores: e.STORES ?? 'browser',
        sinks: e.SINKS,
        spreadMs: +(e.SPREAD ?? 0),
        skipSize: !!e.SKIP,
        layout: JSON.parse(fs.readFileSync(import.meta.dirname + '/layouts.json', 'utf8'))[room],
        rec: fs.readFileSync(`${OUT}/rec-${room.replace('/', '-')}-${page}.jsonl`, 'utf8')
    }
);
const line = `CHROMIUM ${path.basename(e.TREE)} ${b.version()} ${e.TAG ?? ''} ${out} | main-thread task ${
    (100 * (m1.TaskDuration - m0.TaskDuration) / (m1.Timestamp - m0.Timestamp)).toFixed(0)
}% console ${JSON.stringify([...errs])}`;
console.log(line);
fs.appendFileSync(OUT + '/results.txt', line + '\n');
await b.close();
srv.close();
