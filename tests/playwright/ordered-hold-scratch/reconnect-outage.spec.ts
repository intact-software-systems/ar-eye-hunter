// SCRATCH, removed before #1243 is ready. Two real pages, the real rallar object, IndexedDB and api-v1 in memory.
// Modes: lost (message 2's frames dropped), outage (18 s without a socket, ordered), unordered (the same, no
// orderingKey), rejoined (the waiting messages held 4 s after the reconnect, 35 first). Prints a log and one JSON line;
// it asserts only that message 1 arrives.
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    expectFullStackApiReady,
    loginThroughUi,
    readFullStackConfig,
    uniqueSuffix
} from '../rallar-black-box/full-stack-helpers.ts';
const config = readFullStackConfig();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const moduleUrl = `/@fs${path.join(root, 'packages/shared-web/browser/rallar.ts')}`;
const names = (n: number) => `mark-${String(n).padStart(3, '0')}-x`;

async function open(page: Page, roomId: string | undefined, suffix: string): Promise<string> {
    return await page.evaluate(async ({ apiBaseUrl, moduleUrl, roomId, suffix }) => {
        const { rallar } = await import(moduleUrl);
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });
        await rallar.connect({ timeoutMs: 20_000 });
        await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
        const snap = roomId === undefined
            ? await rallar.rooms.create({
                displayName: `hop ${suffix}`,
                joinMode: 'open',
                timeoutMs: 20_000,
                maxAttempts: 3
            })
            : await rallar.rooms.join(roomId, { timeoutMs: 20_000, maxAttempts: 3 });
        const room = rallar.messages.room({
            roomId: snap.group.groupId,
            topicId: 'app.zz.hop',
            typeId: 'app.zz.hop.v1',
            purpose: 'notification',
            access: 'members'
        });
        const w = window as any;
        w.got = [];
        w.fail = [];
        rallar.messages.onOrderingTrackBreak((b: any) => {
            w.breaks = [...(w.breaks ?? []), [Date.now(), JSON.stringify(b).slice(0, 400)]];
        });
        room.onWs((p: any) => {
            w.got.push(p.marker);
            w.at = [...(w.at ?? []), [p.marker, Date.now()]];
        });
        w.sendHop = async (marker: string, key: string | undefined, ttlMs: number, ordered: boolean) => {
            const h = await room.sendWs({ marker }, {
                ...(ordered ? { orderingKey: 'chat' } : {}),
                ack: 'none',
                ttlMs,
                ...(key ? { qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: key } } } } : {})
            });
            w.handles = [...(w.handles ?? []), [marker, h]];
        };
        w.dbs = async () => (await indexedDB.databases()).map((d) => d.name);
        w.close = async () => await rallar.disconnect();
        return snap.group.groupId;
    }, { apiBaseUrl: config.apiBaseUrl, moduleUrl, roomId, suffix });
}

for (const mode of ['lost', 'outage', 'unordered', 'rejoined'] as const) {
    test(`hop ${mode}`, async ({ browser, page, request }) => {
        test.setTimeout(200_000);
        await expectFullStackApiReady(request, config);
        const suffix = uniqueSuffix();
        const other = await (await browser.newContext()).newPage();
        const held: { text: string; send: (t: string) => void; }[] = [];
        const frames: string[] = [];
        let t00 = Date.now();
        const log: string[] = [];
        const L = (x: string) => log.push(`${Date.now() - t00}ms ${x}`);
        let down = false;
        let upAt = Infinity;
        let active: any[] = [];
        let latest: any;
        await page.routeWebSocket((u) => u.host === new URL(config.apiBaseUrl).host, (ws) => {
            if (!down) {
                upAt = Date.now();
            }
            L('A socket ' + (down ? 'refused' : 'open'));
            if (down) {
                void ws.close({ code: 1012, reason: 'down' });
                return;
            }
            const server = ws.connectToServer();
            latest = server;
            active.push(ws, server);
            server.onMessage((m) => {
                const t = String(m);
                if (!down && Date.now() - upAt < 8_000) {
                    if (/control.nack/.test(t)) {
                        L('NACK ' + t.slice(t.indexOf('"payload"'), t.indexOf('"payload"') + 700));
                    }
                    L(
                        'A< ' + (/"typeId":"([^"]+)/.exec(t)?.[1] ?? t.slice(0, 80)) + ' ' +
                            (/(reason\w*|code)":"[^"]+/.exec(t)?.[0] ?? '') + ' ' +
                            (/"presenceRevision\W+\d+/.exec(t)?.[0] ?? '')
                    );
                }
                ws.send(m);
            });
            ws.onMessage((m) => {
                const t = String(m);
                const mark = /mark-(\d+)-x/.exec(t)?.[1];
                if (mark) {
                    const prior = /carrierPriorSeq\W+(\d+)/.exec(t)?.[1];
                    frames.push(`${Number(mark)}:prior=${prior}`);
                    L(`A> ${Number(mark)} prior=${prior}`);
                }
                if (mode === 'rejoined' && mark && Number(mark) > 1) {
                    const at = Number(mark) === 35 ? 4_000 : 4_300;
                    setTimeout(() => {
                        L(`A>> ${Number(mark)}`);
                        server.send(t);
                    }, at);
                    return;
                }
                if (mode === 'lost' && t.includes(names(2))) {
                    held.push({ text: t, send: (x) => server.send(x) });
                    return;
                }
                server.send(m);
            });
        });
        await other.routeWebSocket((u) => u.host === new URL(config.apiBaseUrl).host, (ws) => {
            const server = ws.connectToServer();
            server.onMessage((m) => {
                const t = String(m);
                const k = /mark-(\d+)-x/.exec(t)?.[1];
                if (k) {
                    L('BRAW ' + t.slice(0, 2200));
                    L(`B< ${Number(k)} ${/"ordering":\{[^}]*\}[^}]*\}?/.exec(t.replace(/\\"/g, '"'))?.[0]}`);
                }
                ws.send(m);
            });
            ws.onMessage((m) => {
                const t = String(m);
                server.send(m);
            });
        });
        await loginThroughUi({ page, config, user: config.userA, suffix: `zz-a-${suffix}` });
        await loginThroughUi({ page: other, config, user: config.userB, suffix: `zz-b-${suffix}` });
        const roomId = await open(page, undefined, suffix);
        await open(other, roomId, suffix);
        await page.waitForTimeout(2_000);
        const send = (n: number, key?: string) =>
            page.evaluate(
                ([m, k, t, o]) => (window as any).sendHop(m, k, t, o),
                [names(n), key, mode !== 'lost' && n >= 2 ? 90_000 : 30_000, mode !== 'unordered'] as const
            );
        const got = () => other.evaluate(() => [...(window as any).got] as string[]);
        await send(1);
        await expect.poll(got, { timeout: 8_000 }).toEqual([names(1)]);
        const t0 = Date.now();
        L('start');
        if (mode !== 'lost') {
            down = true;
            for (const w of active) {
                await w.close({ code: 1012, reason: 'down' }).catch(() => undefined);
            }
        }
        await send(2);
        for (let n = 3; n <= 35; n += 1) {
            await page.waitForTimeout(510);
            await send(n, 'position');
        }
        await page.waitForTimeout(1_000);
        const elapsed = Date.now() - t0;
        if (mode === 'lost') {
            latest.send(held[0]!.text);
        }
        else {
            down = false;
            L('up');
        }
        await page.waitForTimeout(38_000);
        const received = await got();
        L(
            'APP ' + JSON.stringify(await other.evaluate(() => [(window as any).at, (window as any).breaks])) + ' t0=' +
                t00
        );
        const ends = await page.evaluate(() =>
            (window as any).handles.filter(([m]: any) => /-(002|035)-/.test(m)).map((
                [m, h]: any
            ) => [m, h.lifecycle().state])
        );
        console.log(
            'LOG ' + mode + '\n' +
                log.slice(log.findIndex((l) => l.includes('start'))).filter((l) =>
                    mode !== 'lost' || !/A> (\d|1\d|2\d) /.test(l)
                ).slice(-60).join('\n')
        );
        console.log(
            JSON.stringify({
                mode,
                elapsed,
                held: held.length,
                received: received.map((m) => Number(m.slice(5, 8))),
                last: frames.slice(-8),
                ends,
                dbs: await page.evaluate(() => (window as any).dbs())
            })
        );
    });
}
