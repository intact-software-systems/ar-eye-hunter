// node run.ts '<json>': one run, see README.md. The ways that are compared are source trees; the server always runs from `serverTree`.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import { createInterface } from 'node:readline';
import { chromium, type Browser, type Page } from 'playwright';

const S = import.meta.dirname, WORK = process.env.BENCH_WORK ?? '/tmp/live-over-server';
const C = {
    players: 3,
    seed: 1,
    arm: 'A',
    tree: '',
    serverTree: process.cwd(),
    settledMs: 15_000,
    badMs: 90_000,
    freeMs: 0,
    tailMs: 32_000,
    delayMs: 25,
    serverDelayMs: 25,
    weak: 'most-neighbours',
    up: null as null | object,
    down: null as null | object,
    badReceiver: null as null | object,
    cut: null as null | [number, number],
    stall: null as null | [number, number],
    isolated: true,
    out: '',
    extra: [] as string[],
    server: [] as string[],
    bothWeak: false,
    vanish: false,
    peerCutAtMs: null as null | number,
    countRows: false,
    port: 18300,
    ...JSON.parse(process.argv[2]!)
};
const HOST = '10.9.0.1', API = `http://${HOST}:${C.port}`, ORIGIN = `http://${HOST}:${C.port + 1}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const sh = (c: string, a: string[], env = {}) =>
    execFileSync(c, a, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const PG = ['-h', '127.0.0.1', '-p', process.env.BENCH_PG_PORT ?? '5439', '-U', 'app'];

class Link {
    lines: string[] = [];
    waiting: ((l: string) => void)[] = [];
    p: ChildProcess;
    constructor(p: ChildProcess) {
        this.p = p;
        createInterface({ input: p.stdout! }).on('line', (l) => {
            const w = this.waiting.shift();
            w ? w(l) : this.lines.push(l);
        });
    }
    next() {
        return new Promise<any>((r) => {
            const l = this.lines.shift();
            l ? r(JSON.parse(l)) : this.waiting.push((x) => r(JSON.parse(x)));
        });
    }
    set(o: object) {
        this.p.stdin!.write(JSON.stringify(o) + '\n');
    }
    async stats() {
        this.p.stdin!.write('stats\n');
        return await this.next();
    }
}
function cpuOf(match: (pid: string) => boolean): number {
    let ticks = 0;
    for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d) && match(d))) {
        try {
            const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ');
            ticks += +f[11]! + +f[12]! + +f[13]! + +f[14]!;
        }
        catch {}
    }
    return ticks * 10; // ms
}
const host = () => {
    const t = cpus().map((c) => c.times);
    const idle = t.reduce((s, x) => s + x.idle, 0);
    return { idle, all: t.reduce((s, x) => s + x.user + x.nice + x.sys + x.idle + x.irq, 0) };
};
const chainBytes = () => {
    const o = sh('iptables', ['-nvxL', 'INPUT']) + sh('iptables', ['-nvxL', 'OUTPUT']);
    const rules = o.split('\n').map((line) => line.trim().split(/\s+/));
    const pick = (match: string) => rules.filter((rule) => rule.includes(match)).reduce((s, rule) => s + +rule[1]!, 0);
    return { in: pick(`dpt:${C.port}`), out: pick(`spt:${C.port}`) };
};

// Rows written so far, by table: [inserted, updated, deleted].
const dbRows = (): Record<string, number[]> =>
    !C.countRows
        ? {}
        : Object.fromEntries(
            sh('psql', [
                ...PG,
                '-Atc',
                'select relname||\' \'||n_tup_ins||\' \'||n_tup_upd||\' \'||n_tup_del from pg_stat_user_tables',
                `bench_${C.port}`
            ])
                .trim().split('\n').map((l) => {
                    const [t, ...n] = l.split(' ');
                    return [t!, n.map(Number)];
                })
        );
const closers: (() => unknown)[] = [];
mkdirSync(WORK, { recursive: true });
async function main() {
    const { build } = await import('esbuild');
    const bundle = (await build({
        stdin: {
            contents: readFileSync(`${S}/page.ts`, 'utf8'),
            resolveDir: C.tree,
            loader: 'ts',
            sourcefile: 'bench-page.ts'
        },
        absWorkingDir: C.tree,
        tsconfig: `${C.tree}/tsconfig.json`,
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        write: false,
        logLevel: 'error',
        nodePaths: [`${process.cwd()}/node_modules`]
    })).outputFiles[0]!.text;
    const web = createServer((q, r) => {
        const js = q.url === '/page.js';
        r.setHeader('content-type', js ? 'text/javascript' : 'text/html');
        r.end(js ? bundle : '<!doctype html><script type=module src=/page.js></script>');
    });
    web.listen(C.port + 1, HOST);
    await once(web, 'listening');
    closers.push(() => {
        web.close();
        web.closeAllConnections();
    });
    const db = `bench_${C.port}`;
    sh('dropdb', [...PG, '--if-exists', '--force', db]);
    sh('createdb', [...PG, '-T', 'bench_template', db]);
    const profile = JSON.parse(
        execFileSync('bun', [
            '-e',
            `import { createFullStackApiProfileEnvironment as f } from './apps/rallar-black-box/playwright-full-stack-api-server.ts'; import { createManagedReplicaLinkEnvironment as g } from './packages/shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts'; console.log(JSON.stringify({ ...f(), ...g('${WORK}', {})(${C.port}) }))`
        ], { cwd: C.serverTree }).toString()
    );
    const log = openSync(`${WORK}/api-${C.port}.log`, 'w');
    const api = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        cwd: C.serverTree,
        stdio: ['ignore', log, log],
        env: {
            ...process.env,
            ...profile,
            DATABASE_URL: `postgres://app:app@127.0.0.1:${process.env.BENCH_PG_PORT ?? '5439'}/${db}`,
            RALLAR_SQL_BACKEND: 'postgres',
            RALLAR_PGLITE_SCHEMA_INIT: 'disabled',
            RALLAR_DB_PUBSUB: 'postgres',
            RALLAR_ICE_RATE_LIMIT_REQUESTS: '2000',
            RALLAR_REGISTRATION_IP_RATE_LIMIT: '2000',
            RALLAR_LOGIN_IP_RATE_LIMIT: '2000',
            RALLAR_API_BASE_URL: API,
            RALLAR_WS_BASE_URL: API.replace('http', 'ws'),
            CORS_ORIGINS: ORIGIN,
            PORT: String(C.port)
        }
    });
    closers.push(async () => {
        if (api.exitCode === null) {
            const e = once(api, 'exit');
            api.kill('SIGKILL');
            await e;
        }
    });
    for (let i = 0;; i++) {
        if (await fetch(`${API}/api/config`).then((r) => r.ok, () => false)) {
            break;
        }
        if (i > 300 || api.exitCode !== null) {
            throw new Error('api did not start');
        }
        await sleep(100);
    }

    const links: Link[] = [], browsers: Browser[] = [], pages: Page[] = [], ids: string[] = [], crashes: string[] = [];
    const args = [
        `--unsafely-treat-insecure-origin-as-secure=${ORIGIN}`,
        '--disable-features=WebRtcHideLocalIpsWithMdns'
    ];
    const chrome = process.env.BENCH_CHROME ?? chromium.executablePath();
    closers.push(async () => {
        await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    });
    closers.push(async () => {
        await Promise.all(links.map(async (l) => {
            const e = once(l.p, 'exit');
            l.p.stdin!.end();
            await e;
        }));
    });
    if (!C.isolated) {
        browsers.push(await chromium.launch({ executablePath: chrome, args }));
    }
    for (let i = 0; i < C.players; i++) {
        if (C.isolated) {
            const link = new Link(
                spawn('bun', [`${S}/link.ts`, String(i + 1)], { stdio: ['pipe', 'pipe', 'inherit'] })
            );
            links.push(link);
            await link.next();
            const shape = { delayMs: C.delayMs, serverDelayMs: C.serverDelayMs };
            link.set({ up: shape, down: shape, seed: C.seed * 100 + i });
            const wrapper = `${WORK}/chrome-pl${i + 1}.sh`;
            writeFileSync(wrapper, `#!/bin/bash\nexec ip netns exec pl${i + 1} ${chrome} "$@"\n`, { mode: 0o755 });
            browsers.push(await chromium.launch({ executablePath: wrapper, args }));
        }
        const page = await (await browsers.at(-1)!.newContext()).newPage();
        pages.push(page);
        page.on('crash', () => crashes.push(`p${i + 1}`));
        page.on('pageerror', (e) => crashes.push(`p${i + 1} ${e.message.slice(0, 200)}`));
        await page.goto(ORIGIN);
        await page.waitForFunction(() => '__bench' in globalThis);
        ids.push(
            await page.evaluate((x) => (globalThis as any).__bench.enter(x), {
                api: API,
                name: `p${i + 1}`,
                room: 'bench',
                create: i === 0
            })
        );
    }
    const call = <T>(i: number, f: string, x?: unknown): Promise<T> =>
        pages[i]!.evaluate(([f, x]) => (globalThis as any).__bench[f as string](x), [f, x]);
    const formed = async () => {
        const counts = await Promise.all(pages.map((_, i) => call<number>(i, 'count')));
        const layout = await call<Record<string, string[]>>(0, 'layout');
        const open = await Promise.all(pages.map((_, i) => call<number>(i, 'links')));
        return counts.every((c) => c === C.players) &&
                ids.every((id, i) => (layout[id]?.length ?? 0) > 0 && open[i]! >= layout[id]!.length)
            ? layout
            : undefined;
    };
    let layout: Record<string, string[]> | undefined;
    for (let i = 0; i < 120 && !(layout = await formed()); i++) {
        await sleep(500);
    }
    if (!layout) {
        throw new Error('VOID room did not form');
    }
    await sleep(3000);
    layout = await call(0, 'layout');
    const degree = ids.map((id) => layout![id]!.length), weak = degree.indexOf(Math.max(...degree));
    // Another publisher the weak player forwards for: a neighbour of the weak one, whose copies pass it if it has others.
    const other = ids.findIndex((id, i) => i !== weak && layout![ids[weak]!]!.includes(id));
    // With a bad receiver, the weak player is healthy and a neighbour of it that does not publish is the bad one.
    const bad = C.badReceiver || C.vanish
        ? ids.findIndex((id, i) => i !== weak && i !== other && layout![ids[weak]!]!.includes(id))
        : weak;
    const mark: Record<string, number> = {};
    const stats: Record<string, unknown> = {};
    const read = async (at: string) => {
        mark[at] = Date.now();
        stats[at] = {
            api: cpuOf((p) => +p === api.pid),
            pg: cpuOf((p) => {
                try {
                    return readFileSync(`/proc/${p}/comm`, 'utf8').startsWith('postgres');
                }
                catch {
                    return false;
                }
            }),
            host: host(),
            server: chainBytes(),
            links: await Promise.all(links.map((l) => l.stats()))
        };
    };
    await read('start');
    await Promise.all(
        pages.map((_, i) =>
            call(i, 'start', {
                publish: i === weak || i === other,
                server: C.arm === 'W' && !C.server.length ? ['live', 'command'] : C.server,
                extra: i === weak ? C.extra : []
            })
        )
    );
    await sleep(C.settledMs);
    let stalling = false;
    if (C.vanish) {
        links[bad]!.set({ up: { loss: 1 }, down: { loss: 1 } });
    }
    else if (C.badReceiver) {
        links[bad]!.set({ down: C.badReceiver });
    }
    else if (links[weak]) {
        links[weak]!.set({ ...(C.up ? { up: C.up } : {}), ...(C.down ? { down: C.down } : {}) });
    }
    if (C.bothWeak) {
        links[other]!.set({ up: C.up! });
    }
    await read('bad');
    const from = mark.bad!;
    const rows0 = dbRows();
    if (C.peerCutAtMs !== null) {
        void (async () => {
            await sleep(from + C.peerCutAtMs! - Date.now());
            links[weak]!.set({ up: { peerCut: true }, down: { peerCut: true } });
        })();
    }
    if (C.cut) {
        void (async () => {
            await sleep(C.cut![0]);
            links[weak]!.set({ up: { serverCut: true }, down: { serverCut: true } });
            await sleep(C.cut![1] - C.cut![0]);
            links[weak]!.set({ up: { serverCut: false }, down: { serverCut: false } });
        })();
    }
    if (C.stall) {
        void (async () => {
            stalling = true;
            for (let k = 0; stalling && k * C.stall![1] < C.badMs - C.stall![0]; k++) {
                await sleep(from + k * C.stall![1] + 5000 - Date.now());
                await call(weak, 'stall', C.stall![0]).catch(() => {});
            }
        })();
    }
    await sleep(from + C.badMs - Date.now());
    stalling = false;
    const clear = { bytesPerSecond: null, loss: 0 };
    if (!C.vanish) {
        links[C.badReceiver ? bad : weak]?.set({ up: clear, down: clear });
    }
    if (C.bothWeak) {
        links[other]!.set({ up: clear });
    }
    await read('free');
    const rows1 = dbRows();
    await sleep(C.freeMs);
    await read('stop');
    await Promise.all(pages.map((_, i) => call(i, 'stop')));
    await sleep(C.tailMs);
    await read('end');
    const layoutEnd = await call<Record<string, string[]>>(0, 'layout').catch(() => ({}));
    const records = await Promise.all(
        pages.map((_, i) => call(i, 'read').catch((e) => ({ lost: String(e).slice(0, 200) })))
    );
    const h0 = (stats.start as any).host, h1 = (stats.stop as any).host;
    const busy = 1 - (h1.idle - h0.idle) / (h1.all - h0.all);
    mkdirSync(`${WORK}/out`, { recursive: true });
    writeFileSync(
        `${WORK}/out/${C.out}.json`,
        JSON.stringify({
            config: C,
            ids,
            weak,
            other,
            bad,
            degree,
            layout,
            layoutEnd,
            mark,
            stats,
            rows: C.countRows ? { before: rows0, after: rows1 } : undefined,
            busy,
            crashes,
            records
        })
    );
    console.log(
        `${C.out} ok busy=${busy.toFixed(2)} degree=${degree} weak=p${weak + 1} other=p${other + 1}${
            crashes.length ? ' crashes ' + crashes.slice(0, 2) : ''
        }`
    );
}
let code = 0;
try {
    await main();
}
catch (e) {
    code = 1;
    console.log(`${C.out} FAILED ${String(e).slice(0, 300)}`);
}
for (const c of closers.reverse()) {
    try {
        await c();
    }
    catch {}
}
process.exit(code);
