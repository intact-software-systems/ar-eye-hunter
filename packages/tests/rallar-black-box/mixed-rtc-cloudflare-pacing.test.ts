import type { ExecFileOptions } from 'node:child_process';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { CloudflareSessions } from '../../../scripts/hosted-rallar/mixed-rtc/cloudflare-sessions.ts';

const provider = vi.hoisted(() => ({ starts: new Array<number>(), launchMs: 0 }));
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
    });
    provider.starts = [];
    provider.launchMs = firstMs;
    const cloudflare = Array.from({ length: count }, (_, index) => 'cloudflare-' + index);
    const sessions = new CloudflareSessions('trial', { github: [], cloudflare });
    expect(await sessions.start(new AbortController().signal)).toBe(true);
    expect(provider.starts).toHaveLength(count);
    for (const start of provider.starts) {
        expect(provider.starts.filter((time) => time >= start && time < start + 1000).length).toBeLessThanOrEqual(3);
    }
    if (firstMs >= 1200) {
        expect(provider.starts[3]).toBe(firstMs);
    }
});
