import type { ExecFileOptions } from 'node:child_process';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { CloudflareSessions } from '../../../scripts/hosted-rallar/mixed-rtc/cloudflare-sessions.ts';

const provider = vi.hoisted(() => ({ starts: new Array<number>(), scripts: new Array<string>(), launchMs: 0 }));
vi.mock('node:child_process', () => ({
    execFile(
        _file: string,
        args: string[],
        _options: ExecFileOptions,
        done: (error: null, result: { stdout: string | Uint8Array; }) => void
    ) {
        if (args.includes('create')) {
            provider.starts.push(performance.now());
            done(null, { stdout: JSON.stringify({ sessionId: 'session-' + provider.starts.length }) });
        }
        else if (args.includes('execute')) {
            provider.scripts.push(args.join(' '));
            vi.advanceTimersByTime(provider.launchMs);
            provider.launchMs = 0;
            done(null, { stdout: new TextEncoder().encode('{"launched":true}') });
        }
        else {
            throw new Error('Unexpected browser operation');
        }
    }
}));
vi.mock('node:timers/promises', () => ({
    async setTimeout(ms: number) {
        vi.advanceTimersByTime(ms);
    }
}));

it.each([
    { count: 5, firstMs: 700 },
    { count: 15, firstMs: 1200 },
    { count: 25, firstMs: 0 }
])('starts at most three of $count Cloudflare browsers per rolling second after a $firstMs ms launch', async ({ count, firstMs }) => {
    vi.useFakeTimers({ toFake: ['performance'] });
    onTestFinished(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });
    vi.stubEnv('RALLAR_BLACK_BOX_INVITATION_CODE', 'summer-party-2027');
    provider.starts = [];
    provider.scripts = [];
    provider.launchMs = firstMs;
    const cloudflare = Array.from({ length: count }, (_, index) => 'cloudflare-' + index);
    const issued: string[] = [];
    const codes: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const [, operation] = /\/api\/auth\/([a-z-]+)\//.exec(url) ?? [];
        const body = JSON.parse(String(init.body));
        if (operation === 'register') {
            codes.push(body.invitationCode);
            return Response.json({}, { status: 201 });
        }
        if (operation === 'login') {
            return Response.json({ accessToken: 'access-token', clientId: 'client' });
        }
        if (operation === 'agent-session-tickets') {
            return Response.json({ tickets: [{ agentId: body.agentIds[0], ticket: 'ticket-of-' + body.agentIds[0] }] });
        }
        expect(new Headers(init.headers).get('authorization')).toBe('Bearer operator-token');
        const agentId = new URL(url).pathname.split('/')[4]!;
        issued.push(agentId);
        return Response.json({ runId: 'trial', agentId, token: 'token-' + agentId, issuedAtEpochMs: 1, expiresAtEpochMs: 2 });
    });
    const sessions = new CloudflareSessions('trial', { github: [], cloudflare }, 'operator-token');
    await sessions.issueRunTokens(new AbortController().signal);
    expect(provider.starts).toEqual([]);
    expect(await sessions.start(new AbortController().signal)).toBe(true);
    expect(provider.starts).toHaveLength(count);
    expect(codes).toEqual(cloudflare.map(() => 'summer-party-2027'));
    const scripts = provider.scripts.join('\n');
    expect(cloudflare.every((agentId) => scripts.includes('agentSessionTicket=ticket-of-' + agentId))).toBe(true);
    expect(/summer-party-2027|access-token|operator-token/.test(scripts)).toBe(false);
    expect(issued.toSorted()).toEqual(cloudflare.toSorted());
    for (const start of provider.starts) {
        expect(provider.starts.filter((time) => time >= start && time < start + 1000).length).toBeLessThanOrEqual(3);
    }
    if (firstMs >= 1200) {
        expect(provider.starts[3]).toBe(firstMs);
    }
});

it('starts no Cloudflare browser without the run tokens', async () => {
    provider.starts = [];
    vi.stubGlobal('fetch', async () => Response.json({ error: 'Admin token is required or invalid.' }, { status: 401 }));
    onTestFinished(() => {
        vi.unstubAllGlobals();
    });
    const sessions = new CloudflareSessions('trial', { github: [], cloudflare: ['cloudflare-1'] }, 'operator-token');
    const { signal } = new AbortController();

    await expect(sessions.issueRunTokens(signal)).rejects.toThrow('HTTP 401');
    expect(await sessions.start(signal)).toBe(false);
    expect(provider.starts).toEqual([]);
});
