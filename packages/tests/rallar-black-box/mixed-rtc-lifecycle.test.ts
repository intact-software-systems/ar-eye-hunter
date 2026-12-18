import { expect, it } from 'vitest';

import { launchCloudflare } from '../../../scripts/hosted-rallar/mixed-rtc/launch-cloudflare.ts';
import { startMixedRtcFleet } from '../../../scripts/hosted-rallar/mixed-rtc/start-mixed-rtc-fleet.ts';

const complete = { stage: 'complete', controllerSucceeded: true, collectionFailure: undefined } as const;
const pair = { github: ['github-01'], cloudflare: ['cloudflare-02'] };

it.each(['success', 'refused', 'startup', 'timeout', 'cancelled', 'cleanup'] as const)(
    'releases only acquired browsers on %s and reports the failed stage',
    async (scenario) => {
        const closed: string[] = [];
        const abort = new AbortController();
        const browser = (name: string) => ({
            close: async () => {
                closed.push(name);
                if (name === 'cloudflare' && scenario === 'cleanup') {
                    throw new Error('private detail');
                }
            }
        });
        const outcome = await startMixedRtcFleet(pair, {
            launchGithub: async () => browser('github'),
            launchCloudflare: async () => {
                if (scenario === 'refused') {
                    throw new Error('429 private detail');
                }
                return browser('cloudflare');
            },
            join: async (_browser, provider) => {
                if (scenario === 'startup' && provider === 'cloudflare') {
                    throw new Error('private ticket');
                }
            },
            run: async () => {
                if (scenario === 'cancelled') {
                    abort.abort();
                }
                if (scenario === 'timeout') {
                    abort.abort(new DOMException('deadline', 'TimeoutError'));
                }
                return complete;
            }
        }, abort.signal);
        expect(closed.sort()).toEqual(scenario === 'refused' ? ['github'] : ['cloudflare', 'github']);
        expect(outcome.cleanup).toBe(scenario !== 'cleanup');
        expect(outcome.stage).toBe(
            {
                success: 'complete',
                refused: 'cloudflare',
                startup: 'join',
                timeout: 'timeout',
                cancelled: 'cancelled',
                cleanup: 'complete'
            }[scenario]
        );
        expect(JSON.stringify(outcome)).not.toContain('private');
    }
);

it('deletes the acquired Cloudflare session even if the caller aborts before CDP connects', async () => {
    const requests: string[] = [];
    const abort = new AbortController();
    const session = await launchCloudflare({
        accountId: 'a'.repeat(32),
        apiToken: 'test-only',
        signal: abort.signal,
        request: async (url, options) => {
            requests.push(options.method + ' ' + url);
            expect(options.signal.aborted).toBe(false);
            return Response.json({ sessionId: '1909cef7-23e8-4394-bc31-27404bf4348f' });
        }
    });
    abort.abort();
    await session.close();
    expect(requests.map((value) => value.split('/devtools/').at(-1))).toEqual([
        'browser?keep_alive=60000',
        'browser/1909cef7-23e8-4394-bc31-27404bf4348f'
    ]);
    expect(requests[1]).toMatch(/^DELETE /);
});

it('leaves external Cloudflare lifecycle to the signed-in CLI while still closing the GitHub browser', async () => {
    let closed = false;
    const outcome = await startMixedRtcFleet(pair, {
        launchGithub: async () => ({
            close: async () => {
                closed = true;
            }
        }),
        launchCloudflare: undefined,
        join: async (_github, provider) => {
            expect(provider).toBe('github');
        },
        run: async () => complete
    }, new AbortController().signal);
    expect(outcome.stage).toBe('complete');
    expect(closed).toBe(true);
});

it.each([401, 429])('reports HTTP %i without retrying acquisition or leaking the provider response', async (status) => {
    let calls = 0;
    const signal = new AbortController().signal;
    const outcome = await startMixedRtcFleet(pair, {
        launchGithub: async () => ({ close: async () => {} }),
        launchCloudflare: () =>
            launchCloudflare({
                accountId: 'a'.repeat(32),
                apiToken: 'test-only',
                signal,
                request: async () => {
                    calls++;
                    return new Response('private provider message', { status });
                }
            }),
        join: async () => {},
        run: async () => complete
    }, signal);
    expect(calls).toBe(1);
    expect(outcome).toEqual({ stage: 'cloudflare', cleanup: true, throttled: status === 429, providerHttpStatus: status });
});

it('releases every acquired session after partial provisioning and continues past a failed close', async () => {
    const closed: string[] = [];
    const launch = async (id: string) => {
        if (id === 'cloudflare-04') {
            throw new Error('Cloudflare HTTP 429');
        }
        return {
            close: async () => {
                closed.push(id);
                if (id === 'github-01') {
                    throw new Error('close');
                }
            }
        };
    };
    const outcome = await startMixedRtcFleet({ github: ['github-01', 'github-02'], cloudflare: ['cloudflare-03', 'cloudflare-04'] }, {
        launchGithub: launch,
        launchCloudflare: launch,
        join: async () => {},
        run: async () => complete
    }, new AbortController().signal);
    expect(outcome).toMatchObject({ stage: 'cloudflare', cleanup: false, throttled: true });
    expect(closed.sort()).toEqual(['cloudflare-03', 'github-01', 'github-02']);
});
