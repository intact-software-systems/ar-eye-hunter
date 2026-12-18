import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { decodeApiV1Configuration } from '../../../apps/api-v1/src/configuration/decode-api-v1-configuration.ts';
import { toApiBunServeOptions } from '../../../apps/api-v1/src/runtime/to-api-bun-serve-options.ts';
import { validDecodeApiV1ConfigurationInput } from '../../../apps/api-v1/test/configuration/api-v1-configuration-test-fixture.ts';
import { observeApiSockets } from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-api-sockets.ts';
import { computeSocketClosures } from '../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-socket-closures.ts';

if (process.env.RALLAR_BLACK_BOX_KEEPALIVE_CONTROL !== '1') {
    throw new Error('Opt in to the local idle socket control first');
}
const api = new URL('../../../apps/api-v1/package.json', import.meta.url);
const { Hono } = await import(import.meta.resolve('hono', api.href));
const { upgradeWebSocket, websocket } = await import(import.meta.resolve('hono/bun', api.href));
const configuration = decodeApiV1Configuration({
    ...validDecodeApiV1ConfigurationInput(),
    defaultsSource: JSON.parse(readFileSync(new URL('./resources/configuration/defaults-config.json', api), 'utf8'))
});
const app = new Hono();
app.get('/', upgradeWebSocket(() => ({ onMessage() {} })));
const directory = mkdtempSync(join(tmpdir(), 'keepalive-'));
try {
    observeApiSockets(directory, websocket);
    const options = toApiBunServeOptions(configuration, { fetch: app.fetch, websocket });
    const server = Bun.serve({ ...options, hostname: '127.0.0.1', port: 0 });
    try {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            // Sequential opens give stable server ordinals. No control frames are sent by the test.
            await page.evaluate(async (url) => {
                const sockets: WebSocket[] = [];
                for (let i = 0; i < 2; i++) {
                    const socket = new WebSocket(url);
                    sockets.push(socket);
                    await new Promise<void>((resolve, reject) => {
                        socket.onopen = () => resolve();
                        socket.onerror = () => reject(new Error('Local socket upgrade failed'));
                    });
                }
                setInterval(() => sockets[1].send('active'), 15000);
            }, 'ws://127.0.0.1:' + server.port);
            const start = Date.now();
            await delay(140000);
            const cutoff = Date.now();
            const rows = readFileSync(join(directory, 'socket.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
            const evidence = computeSocketClosures({ pressureStartedAtEpochMs: null, firstCleanupAtEpochMs: cutoff, browsers: [], timings: [], server: rows });
            console.log(
                JSON.stringify({
                    ...evidence,
                    idleMs: cutoff - start,
                    activeReceives: rows.filter((row) => row.socket === 2 && row.kind === 'received').length
                })
            );
        }
        finally {
            await browser.close();
        }
    }
    finally {
        await server.stop(true);
    }
}
finally {
    rmSync(directory, { recursive: true, force: true });
}
