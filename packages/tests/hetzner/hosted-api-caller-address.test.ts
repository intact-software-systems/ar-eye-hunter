import { once } from 'node:events';
import { request, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import { text } from 'node:stream/consumers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startHostedApiCaddy, type HostedApiCaddy } from './start-hosted-api-caddy.ts';

const madeUp = '203.0.113.9';

// The nearby setting of a rollout trusts this proxy to state the caller's address, and nothing of what the caller states.
describe('the caller\'s address on the hosted api host', () => {
    let api: HostedApiCaddy | undefined;

    beforeAll(async () => {
        api = await startHostedApiCaddy([
            'respond `{"peer":"{http.request.remote.host}","forwardedFor":"{http.request.header.X-Forwarded-For}","realIp":"{http.request.header.X-Real-Ip}","cloudflare":"{http.request.header.Cf-Connecting-Ip}","forwarded":"{http.request.header.Forwarded}","worker":"{http.request.header.Cf-Worker}"}`'
        ]);
        await vi.waitFor(async () => expect((await readReceived({})).peer).toBe('127.0.0.1'), { timeout: 20_000 });
    }, 60_000);

    afterAll(async () => {
        await api?.stop();
    });

    it('is the one address of the connection, whatever the caller sends, and a Worker stays known as one', async () => {
        const plain = await readReceived({});
        expect(isIP(plain.forwardedFor)).not.toBe(0);
        expect(plain).toEqual({ peer: '127.0.0.1', forwardedFor: plain.forwardedFor, realIp: plain.forwardedFor, cloudflare: '', forwarded: '', worker: '' });

        const received = await readReceived({
            'X-Forwarded-For': [madeUp, '203.0.113.10'],
            'X-Real-IP': madeUp,
            'CF-Connecting-IP': madeUp,
            Forwarded: `for=${madeUp}`,
            'CF-Worker': 'example.test'
        });

        expect(received).toEqual({ ...plain, worker: 'example.test' });
    });

    async function readReceived(headers: OutgoingHttpHeaders): Promise<Readonly<Record<string, string>>> {
        const [answer] = await once(request({ host: '127.0.0.1', port: api?.port, path: '/api/config', headers }).end(), 'response') as [IncomingMessage];
        return JSON.parse(await text(answer)) as Readonly<Record<string, string>>;
    }
});
