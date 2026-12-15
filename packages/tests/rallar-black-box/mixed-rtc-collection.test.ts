import { spawnSync, type ExecFileOptions } from 'node:child_process';
import {
    mkdtemp,
    readFile,
    rm,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { JsonComparisonObject } from '@shared-test/json-compare/compare-json-values.ts';
import * as Fleet from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import * as Ice from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import type { MixedRoster } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import { runHostedRecipe, type HostedRecipeConfig } from '../../../scripts/hosted-rallar/mixed-rtc/run-hosted-recipe.ts';
import { startMixedRtcFleet } from '../../../scripts/hosted-rallar/mixed-rtc/start-mixed-rtc-fleet.ts';
import { createCountedPage } from './bounded-wait-clock-fixture.ts';

interface Trial {
    readonly config: HostedRecipeConfig;
    readonly responses: Map<string, Response | Error>;
    readonly abort: AbortController;
}

vi.mock('node:fs/promises', { spy: true });
vi.mock('node:timers/promises', { spy: true });

interface Controller {
    error: Error | null;
    launch: { readonly command: string; readonly options: ExecFileOptions; } | undefined;
}

const controller = vi.hoisted((): Controller => ({
    error: null,
    launch: undefined
}));
vi.mock('node:child_process', async (importOriginal) => ({
    ...await importOriginal<typeof import('node:child_process')>(),
    execFile(_file: string, args: string[], options: ExecFileOptions, callback: (error: Error | null) => void) {
        controller.launch = { command: args.at(-1) ?? '', options };
        return { stdin: { on() {}, end: () => callback(controller.error) } };
    }
}));

const pair = { github: ['github-01'], cloudflare: ['cloudflare-02'] };
const fleet = { github: ['github-01', 'github-02'], cloudflare: ['cloudflare-03'] };
const sample = { selected: true, local: 'relay', remote: 'host', currentRoundTripTime: 0.125, address: 'private-address' };

async function createTrialDirectory() {
    const directory = await mkdtemp(join(tmpdir(), 'mixed-rtc-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

async function prepareRun(roster: MixedRoster): Promise<Trial> {
    const directory = await createTrialDirectory();
    onTestFinished(() => {
        vi.unstubAllGlobals();
        vi.mocked(delay).mockReset();
        vi.restoreAllMocks();
        controller.launch = undefined;
        controller.error = null;
    });
    await writeFile(join(directory, 'manifest.json'), '{}');
    const agents = [...roster.github, ...roster.cloudflare].map((agentId) => ({
        runId: 'trial',
        agentId,
        connected: true,
        identity: {
            applicationId: 'rallar-server',
            workspaceId: 'default',
            groupId: 'trial',
            provider: roster.github.includes(agentId) ? 'github-actions' : 'cloudflare'
        }
    }));
    const responses = new Map<string, Response | Error>([
        ['trial', Response.json({ runId: 'trial', agents })],
        ['events.jsonl', new Response('')]
    ]);
    vi.stubGlobal('fetch', async (url: string) => {
        const name = url.slice(url.lastIndexOf('/') + 1);
        const response = responses.get(name);
        if (name === 'results.jsonl' && !response) {
            return new Response('{"private":"ignored"}');
        }
        if (!(response instanceof Response)) {
            throw response ?? new Error('unexpected request');
        }
        return response;
    });
    const abort = new AbortController();
    const config = { directory, roster, signal: abort.signal, host: 'private-host', user: 'private-user', readToken: 'private-token', runId: 'trial' };
    return { config, responses, abort };
}

async function runTrial(config: HostedRecipeConfig) {
    const launch = async () => ({ close: async () => {} });
    const outcome = await startMixedRtcFleet(config.roster, {
        launchGithub: launch,
        launchCloudflare: launch,
        join: async (_session, provider, agentId) => ({
            agentId,
            page: createCountedPage(() => {
                if (provider === 'cloudflare') {
                    throw new Error('private browser error');
                }
                return [sample];
            })
        }),
        run: (agents) => runHostedRecipe(config, agents)
    }, config.signal);
    expect(JSON.stringify(outcome)).not.toContain('private');
    return outcome;
}

function createInterruptedResponse() {
    return new Response(
        new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('{}\n'));
            },
            pull(controller) {
                controller.error(new Error('private interruption'));
            }
        })
    );
}

const malformedUtf8 = Uint8Array.of(123, 34, 120, 34, 58, 34, 255, 34, 125);

it.each(
    [
        ['results.jsonl', Response.error(), { step: 'results-fetch' }],
        ['results.jsonl', new Response('true'), { step: 'results-decode', httpStatus: 200 }],
        ['results.jsonl', new Response(malformedUtf8), { step: 'results-decode', httpStatus: 200 }],
        ['results.jsonl', new Response(null, { status: 204 }), { step: 'results-fetch', httpStatus: 204 }],
        ['results.jsonl', new Error('private-network'), { step: 'results-fetch' }],
        ['results.jsonl', new Response('private-body', { status: 403 }), { step: 'results-fetch', httpStatus: 403 }],
        ['results.jsonl', new Response('{"private":'), { step: 'results-decode', httpStatus: 200 }],
        ['results.jsonl', createInterruptedResponse(), { step: 'results-decode', httpStatus: 200 }],
        ['events.jsonl', new Error('private-network'), { step: 'events-fetch' }],
        ['events.jsonl', new Response('private-body', { status: 503 }), { step: 'events-fetch', httpStatus: 503 }],
        ['events.jsonl', new Response(null, { status: 204 }), { step: 'events-fetch', httpStatus: 204 }],
        ['events.jsonl', new Response('{}\n{"private":'), { step: 'events-stream', httpStatus: 200 }],
        ['events.jsonl', createInterruptedResponse(), { step: 'events-stream', httpStatus: 200 }]
    ] as const
)('reports %s failure case %# without losing persisted fleet ICE', async (name, response, collectionFailure) => {
    const { config, responses } = await prepareRun(fleet);
    responses.set(name, response);
    expect(await runTrial(config)).toEqual({ stage: 'evidence', cleanup: true, throttled: false, controllerSucceeded: true, collectionFailure });
    const ice = await readFile(join(config.directory, 'ice.json'), 'utf8');
    expect(ice).not.toContain('private');
    expect(JSON.parse(ice).observations).toEqual(fleet.github.map((agentId) => ({ agentId, route: 'TURN', iceRttMs: 125 })));
    expect(JSON.parse(ice)).toMatchObject({
        runId: 'trial',
        coverage: {
            planned: 3,
            sampled: 2,
            measured: 2,
            observers: [
                { agentId: 'github-01', measured: true },
                { agentId: 'github-02', measured: true },
                { agentId: 'cloudflare-03', routes: [], measured: false }
            ]
        }
    });
    await expect(readFile(join(config.directory, 'receipts.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it.each(
    [
        ['results.jsonl', 403, 'evidence', 'results-fetch'],
        ['events.jsonl', 503, 'evidence', 'events-fetch'],
        ['trial', 403, 'readiness', undefined],
        ['trial', 404, 'delivery', undefined]
    ] as const
)('cancels the rejected %s body and preserves HTTP %i even when cancellation rejects', async (name, status, stage, step) => {
    const { config, responses } = await prepareRun(fleet);
    let cancelled = false;
    const rejected = new Response(
        new ReadableStream({
            cancel() {
                cancelled = true;
                throw new Error('private-cancel');
            }
        }),
        { status }
    );
    if (status === 404) {
        vi.stubGlobal('fetch', vi.fn(fetch).mockResolvedValueOnce(rejected));
    }
    else {
        responses.set(name, rejected);
    }
    const outcome = await runTrial(config);
    expect(outcome.stage).toBe(stage);
    expect(outcome.collectionFailure).toEqual(step ? { step, httpStatus: status } : undefined);
    expect(cancelled).toBe(true);
});

it.each(
    [
        ['cancelled', 'AbortError', true],
        ['timeout', 'TimeoutError', false]
    ] as const
)('closes both browsers and keeps the controller result on %s during a stalled ICE read', async (stage, name, controllerSucceeded) => {
    const { config, abort } = await prepareRun(pair);
    controller.error = controllerSucceeded ? null : new Error('private-controller');
    const entered = Promise.withResolvers<void>();
    const stalled = Promise.withResolvers<never>();
    const waitForClose = () => {
        entered.resolve();
        return stalled.promise;
    };
    const closed = new Set<string>();
    const launch = async (id: string) => ({
        async close() {
            closed.add(id);
            stalled.reject(new Error('private-page-closed'));
        }
    });
    const outcome = startMixedRtcFleet(config.roster, {
        launchGithub: launch,
        launchCloudflare: launch,
        join: async (_session, _provider, agentId) => ({ agentId, page: createCountedPage(waitForClose) }),
        run: (agents) => runHostedRecipe(config, agents)
    }, config.signal);
    await entered.promise;
    abort.abort(new DOMException('private-stop', name));
    expect(await outcome).toEqual({ stage, controllerSucceeded, cleanup: true, throttled: false });
    expect(closed).toEqual(new Set(['github-01', 'cloudflare-02']));
    await expect(readFile(join(config.directory, 'receipts.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('keeps the fleet controller inside the original pilot signal without truncating the recipe', async () => {
    const { config } = await prepareRun(fleet);
    const prepare = spawnSync(process.execPath, [
        'scripts/hosted-rallar/mixed-rtc/prepare.ts',
        'trial',
        config.directory,
        '2',
        '1'
    ]);
    expect(prepare.status).toBe(0);
    const directory = join(config.directory, 'trial');
    const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
    await runTrial({ ...config, directory });
    if (!controller.launch) {
        throw new Error('Expected the distributed controller to start.');
    }
    const { command, options } = controller.launch;
    const shellSeconds = Number(/exec timeout (\d+) bash/.exec(command)?.[1]);
    expect(shellSeconds).toBeGreaterThan(manifest.metadata.recommendedTerminalTimeoutSeconds);
    expect(shellSeconds).toBeLessThanOrEqual(480 - 20);
    expect(options.signal).toBe(config.signal);
    expect(options.timeout).toBeUndefined();
});

it('omits the controller result if the manifest cannot be read', async () => {
    const { config } = await prepareRun(pair);
    await rm(join(config.directory, 'manifest.json'));
    expect(await runTrial(config)).toEqual({ stage: 'controller', cleanup: true, throttled: false });
});

async function replayPair(results: string | Uint8Array, samples: string | Uint8Array) {
    const directory = await createTrialDirectory();
    const resultsPath = join(directory, 'results.jsonl');
    const samplesPath = join(directory, 'samples.jsonl');
    await writeFile(resultsPath, results);
    await writeFile(samplesPath, samples);
    return spawnSync(process.execPath, ['scripts/hosted-rallar/mixed-rtc/verify.ts', 'trial', resultsPath, samplesPath], { encoding: 'utf8' });
}

it.each(
    [
        ['nonobject result', 'true', ''],
        ['invalid UTF-8 in results', malformedUtf8, ''],
        ['invalid UTF-8 in samples', '{}', malformedUtf8]
    ] as const
)('rejects %s on offline replay', async (_scenario, results, samples) => {
    const replay = await replayPair(results, samples);
    expect(replay.status).toBe(2);
    expect(replay.stdout).toBe('');
    expect(replay.stderr).toContain('Could not read RTC evidence');
});

it('keeps valid offline ICE samples independent from a failed delivery verdict', async () => {
    const replay = await replayPair('{}', JSON.stringify({ ...sample, runId: 'trial', agentId: 'github-01' }));
    expect(replay.status).toBe(1);
    expect(replay.stdout).not.toContain('private');
    expect(JSON.parse(replay.stdout)).toMatchObject({ passed: false, observations: [{ agentId: 'github-01', route: 'TURN', iceRttMs: 125 }] });
});

it.each([['ice.json', 'ice-write'], ['receipts.json', 'receipts-write']])('preserves existing %s and reports its write failure', async (name, step) => {
    const { config } = await prepareRun(fleet);
    const path = join(config.directory, name);
    await writeFile(path, 'existing');
    expect(await runTrial(config)).toEqual({ stage: 'evidence', cleanup: true, throttled: false, controllerSucceeded: true, collectionFailure: { step } });
    expect(await readFile(path, 'utf8')).toBe('existing');
});

it.each(['ice', 'receipts'])('reports %s analysis failure separately from retrieval, writes and delivery', async (source) => {
    const { config } = await prepareRun(fleet);
    const fail = () => {
        throw new Error('private-analysis');
    };
    if (source === 'ice') {
        vi.spyOn(Ice, 'computeIceSummary').mockImplementationOnce(fail);
    }
    else {
        vi.spyOn(Fleet, 'computeFleetReceipts').mockImplementationOnce(fail);
    }
    expect(await runTrial(config)).toEqual({
        stage: 'evidence',
        cleanup: true,
        throttled: false,
        controllerSucceeded: true,
        collectionFailure: { step: 'report-analysis' }
    });
});

it('retains the controller failure when the event stream also fails', async () => {
    const { config, responses } = await prepareRun(fleet);
    vi.mocked(delay).mockResolvedValue(undefined);
    controller.error = new Error('private-controller');
    responses.set('events.jsonl', new Response('{"private":'));
    expect(await runTrial(config)).toEqual({
        stage: 'evidence',
        cleanup: true,
        throttled: false,
        controllerSucceeded: false,
        collectionFailure: { step: 'events-stream', httpStatus: 200 }
    });
});

it.each([[true, 'delivery'], [false, 'controller']] as const)('keeps partial receipts when controller success is %s', async (controllerSucceeded, stage) => {
    const { config } = await prepareRun(fleet);
    vi.mocked(delay).mockResolvedValue(undefined);
    controller.error = controllerSucceeded ? null : new Error('private-controller');
    expect(await runTrial(config)).toEqual({ stage, cleanup: true, throttled: false, controllerSucceeded });
    const receipts = await readFile(join(config.directory, 'receipts.json'), 'utf8');
    expect(receipts).not.toContain('private');
    expect(JSON.parse(receipts)).toMatchObject({ planned: 3, ready: 0, passed: false });
});

it('separates replayed, missing and recorded starts from the delivery verdict', async () => {
    const { config, responses } = await prepareRun(fleet);
    const first = createStart({ roster: fleet, agentId: 'github-01', peerId: 'private-a', peerIds: ['private-b'] });
    const second = createStart({ roster: fleet, agentId: 'github-02', peerId: 'private-b', peerIds: ['private-a'] });
    responses.set('results.jsonl', new Response([first, JSON.stringify({ ...JSON.parse(second), replayed: true })].join('\n')));
    expect(await runTrial(config)).toMatchObject({ stage: 'delivery', controllerSucceeded: true });
    const receipts = await readFile(join(config.directory, 'receipts.json'), 'utf8');
    expect(receipts).not.toContain('private');
    expect(JSON.parse(receipts).startResults).toEqual([
        { agentId: 'github-01', status: 'recorded' },
        { agentId: 'github-02', status: 'invalid' },
        { agentId: 'cloudflare-03', status: 'missing' }
    ]);
});

it('preserves an abort over an interrupted stream and still cleans up', async () => {
    const { config, responses, abort } = await prepareRun(fleet);
    responses.set(
        'events.jsonl',
        new Response(
            new ReadableStream({
                pull(controller) {
                    abort.abort();
                    controller.error(new Error('private-cancellation'));
                },
                start(controller) {
                    controller.enqueue(new Uint8Array());
                }
            })
        )
    );
    expect(await runTrial(config)).toEqual({
        stage: 'cancelled',
        cleanup: true,
        throttled: false,
        controllerSucceeded: true,
        collectionFailure: { step: 'events-stream', httpStatus: 200 }
    });
});

it('qualifies a pair using results and the surviving ICE sample alone', async () => {
    const { config, responses } = await prepareRun(pair);
    responses.delete('events.jsonl');
    responses.set(
        'results.jsonl',
        new Response(
            [
                createStart({ roster: pair, agentId: 'github-01', peerId: 'a', peerIds: ['b'] }),
                createStart({ roster: pair, agentId: 'cloudflare-02', peerId: 'b', peerIds: ['a'] })
            ].join('\n')
        )
    );
    expect(await runTrial(config)).toEqual({ stage: 'complete', cleanup: true, throttled: false, controllerSucceeded: true });
    const receipts = await readFile(join(config.directory, 'receipts.json'), 'utf8');
    expect(receipts).not.toContain('private');
    expect(JSON.parse(receipts)).toMatchObject({ runId: config.runId, passed: true, observations: [{ agentId: 'github-01', route: 'TURN', iceRttMs: 125 }] });
    await expect(readFile(join(config.directory, 'ice.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('qualifies a fleet with just one measured observer and writes the same ICE evidence to both artifacts', async () => {
    const roster = { github: ['github-01'], cloudflare: ['cloudflare-02', 'cloudflare-03'] };
    const { config, responses } = await prepareRun(roster);
    const starts = [
        createStart({ roster, agentId: 'github-01', peerId: 'a', peerIds: ['b', 'c'] }),
        createStart({ roster, agentId: 'cloudflare-02', peerId: 'b', peerIds: ['a'] }),
        createStart({ roster, agentId: 'cloudflare-03', peerId: 'c', peerIds: ['a'] })
    ];
    const events = [
        { agentId: 'github-01', value: createReceipt('a', 'b') },
        { agentId: 'github-01', value: createReceipt('a', 'c') },
        { agentId: 'cloudflare-02', value: createReceipt('b', 'a') },
        { agentId: 'cloudflare-03', value: createReceipt('c', 'a') }
    ];
    const resultsText = starts.join('\n');
    const eventsText = events.map((row) => JSON.stringify(row)).join('\n');
    responses.set('results.jsonl', new Response(resultsText));
    responses.set('events.jsonl', new Response(eventsText));
    expect((await runTrial(config)).stage).toBe('complete');
    const ice = JSON.parse(await readFile(join(config.directory, 'ice.json'), 'utf8'));
    const receipts = JSON.parse(await readFile(join(config.directory, 'receipts.json'), 'utf8'));
    expect(ice).toMatchObject({ runId: 'trial', coverage: { planned: 3, sampled: 1, measured: 1 } });
    expect(receipts).toMatchObject({ ...ice, passed: true });

    const resultsPath = join(config.directory, 'results.jsonl');
    const eventsPath = join(config.directory, 'events.jsonl');
    const icePath = join(config.directory, 'ice.json');
    await writeFile(resultsPath, resultsText);
    await writeFile(eventsPath, eventsText);
    const replay = (paths: string[]) =>
        spawnSync(process.execPath, [
            'scripts/hosted-rallar/mixed-rtc/verify.ts',
            'trial',
            '--fleet',
            '1',
            '2',
            resultsPath,
            eventsPath,
            ...paths
        ], { encoding: 'utf8' });
    const delivery = replay([]);
    expect(delivery.status).toBe(0);
    expect(JSON.parse(delivery.stdout)).not.toHaveProperty('coverage');
    const verified = replay([icePath]);
    expect(verified.status).toBe(0);
    expect(JSON.parse(verified.stdout)).toEqual(receipts);

    await writeFile(icePath, JSON.stringify({ ...ice, observations: [] }));
    const empty = replay([icePath]);
    expect(empty.status).toBe(0);
    expect(JSON.parse(empty.stdout)).toMatchObject({ passed: true, routes: [], coverage: { sampled: 0, measured: 0 } });
});

function createReceipt(peerId: string, remotePeerId: string): JsonComparisonObject {
    return {
        connection: 'absenceRtc',
        kind: 'message',
        transport: 'realtime',
        topic: 'rallar.browser.realtime.message',
        payload: {
            peerId,
            remotePeerId,
            roomId: 'trial',
            data: { topic: 'black-box.absence.control', marker: 'same-room-positive-control', actor: remotePeerId }
        }
    };
}

interface StartInput {
    readonly roster: MixedRoster;
    readonly agentId: string;
    readonly peerId: string;
    readonly peerIds: readonly string[];
}

function createStart({ roster, agentId, peerId, peerIds }: StartInput) {
    const commandId = 'distributed-dist-trial-start-' + agentId + '-rtc-absence-wait-recipe';
    const roomId = 'trial';
    const results = [
        { commandId: 'rtc-absence-connect', ok: true, value: { roomId, clientId: peerId, sessionId: peerId } },
        {
            commandId: 'mixed-connected',
            kind: 'barrier',
            ok: true,
            value: { barrierId: 'mixed-connected', outcome: 'released', arrivedAgentIds: [...roster.github, ...roster.cloudflare] }
        },
        {
            commandId: 'rtc-absence-send-control',
            ok: true,
            value: { roomId, actor: peerId, peerIds, status: 'sent', results: peerIds.map((target) => ({ peerId: target, result: { status: 'sent' } })) }
        },
        { commandId: 'rtc-absence-positive-control', ok: true, value: { event: createReceipt(peerId, peerIds[0]) } }
    ];
    return JSON.stringify({ agentId, commandId, status: 'SUCCESS', replayed: false, ok: true, fullResult: { ok: true, commandId, value: { results } } });
}

it('withholds controller launch if the readiness deadline expires while reading the manifest', async () => {
    const { config } = await prepareRun(pair);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const manifest = await readFile(join(config.directory, 'manifest.json'));
    vi.mocked(readFile).mockImplementationOnce(async () => {
        clock.mockReturnValue(165000);
        return manifest;
    });
    expect.soft(await runTrial(config)).toEqual({ stage: 'readiness', cleanup: true, throttled: false });
    expect(controller.launch).toBeUndefined();
});

it('cancels a final readiness request at the remaining deadline and rejects a late ready response', async () => {
    const { config } = await prepareRun(pair);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    // Node's native AbortSignal.timeout runs on a separate clock from fake timers.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
        const timer = new AbortController();
        setTimeout(() => timer.abort(), milliseconds);
        return timer.signal;
    });
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const pending = Promise.withResolvers<AbortSignal>();
    const ready = Promise.withResolvers<void>();
    const request = fetch;
    vi.stubGlobal(
        'fetch',
        vi.fn(request).mockImplementationOnce(async () => {
            clock.mockReturnValue(164000);
            return new Response(null, { status: 404 });
        }).mockImplementationOnce(async (...args) => {
            const signal = args[1]?.signal;
            if (signal) {
                pending.resolve(signal);
            }
            await ready.promise;
            return request(...args);
        })
    );

    const outcome = runTrial(config);
    await vi.advanceTimersToNextTimerAsync();
    const signal = await pending.promise;
    vi.advanceTimersByTime(999);
    expect.soft(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    clock.mockReturnValue(165001);
    expect.soft(signal.aborted).toBe(true);
    ready.resolve();
    expect.soft(await outcome).toEqual({ stage: 'readiness', cleanup: true, throttled: false });
    expect(controller.launch).toBeUndefined();
});

it.each(['complete', 'interrupted', 'regressed'])('drains late starts after controller failure with a %s refresh before reading events', async (mode) => {
    const { config } = await prepareRun(fleet);
    controller.error = new Error('private-failure');
    const starts = [
        createStart({ roster: fleet, agentId: 'github-01', peerId: 'private-a', peerIds: ['private-b'] }),
        createStart({ roster: fleet, agentId: 'github-02', peerId: 'private-b', peerIds: ['private-a'] }),
        createStart({ roster: fleet, agentId: 'cloudflare-03', peerId: 'private-c', peerIds: ['private-a'] })
    ];
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    vi.mocked(delay).mockImplementation(async (ms = 0) => {
        vi.advanceTimersByTime(ms);
    });
    const refresh = mode === 'regressed'
        ? [starts[0], starts[0], ...starts.slice(1)].join('\n')
        : mode === 'complete'
        ? starts.join('\n')
        : 'private-corrupt';
    const snapshots = [
        new Response(''),
        new Response(starts[0]),
        new Response(starts.slice(0, 2).join('\n')),
        new Response(refresh)
    ];
    const request = fetch;
    vi.stubGlobal('fetch', async (url: string) => {
        if (url.endsWith('results.jsonl')) {
            if (snapshots.length === 1 && performance.now() < 16000) {
                return new Response(starts.slice(0, 2).join('\n'));
            }
            return snapshots.shift() ?? Response.error();
        }
        if (url.endsWith('events.jsonl') && snapshots.length) {
            throw new Error('premature events');
        }
        return request(url);
    });
    const outcome = await runTrial(config);
    const receipts = await readFile(join(config.directory, 'receipts.json'), 'utf8');
    expect(receipts).not.toContain('private');
    expect(JSON.parse(receipts)).toMatchObject({
        ready: mode === 'complete' ? 3 : 2,
        passed: false,
        startResults: [
            { agentId: 'github-01', status: 'recorded' },
            { agentId: 'github-02', status: 'recorded' },
            { agentId: 'cloudflare-03', status: mode === 'complete' ? 'recorded' : 'missing' }
        ]
    });
    expect(outcome).toMatchObject({ controllerSucceeded: false, stage: mode === 'complete' ? 'controller' : 'evidence' });
    if (mode !== 'complete') {
        expect(outcome.collectionFailure).toEqual({ step: 'results-decode', httpStatus: mode === 'regressed' ? undefined : 200 });
    }
});

it.each(['events', 'results'])('keeps sanitized fleet diagnostics when %s fails', async (source) => {
    const { config, responses } = await prepareRun(fleet);
    responses.set('results.jsonl', new Response(createStart({ roster: fleet, agentId: 'github-01', peerId: 'private-a', peerIds: ['private-b'] })));
    const commandId = 'rtc-absence-connect';
    const payload = {
        commandId,
        kind: 'rtc.connect',
        ok: true,
        status: 'ok',
        startedAtEpochMs: 1,
        endedAtEpochMs: 2,
        durationMs: 1,
        value: { clientId: 'private-client', sessionId: 'private-session', roomId: 'trial' }
    };
    const value = {
        commandId,
        kind: 'result',
        topic: 'rallar.bb.command.result',
        eventId: 'private-event',
        atEpochMs: 2,
        history: { runtimeId: 'private-runtime', generation: 1, ordinal: 3 },
        payload
    };
    responses.set('events.jsonl', new Response(JSON.stringify({ agentId: 'github-01', commandId, value })));
    responses.set(source + '.jsonl', new Response('private-error', { status: 503 }));
    expect(await runTrial(config)).toMatchObject({ stage: 'evidence', collectionFailure: { step: source + '-fetch', httpStatus: 503 } });
    const receipts = await readFile(join(config.directory, 'receipts.json'), 'utf8');
    expect(receipts).not.toContain('private');
    const report = JSON.parse(receipts);
    expect(report).toMatchObject({ incomplete: true, passed: false, collectionFailure: { step: source + '-fetch' } });
    if (source === 'events') {
        expect(report.agents[0]).toMatchObject({ agentId: 'github-01', targets: 1 });
    }
    else {
        expect(report.commandOnly[0].steps[0]).toMatchObject({ status: 'success' });
    }
});

it('stops pending result retries at cancellation and keeps the first snapshot', async () => {
    const { config, abort } = await prepareRun(fleet);
    controller.error = new Error('private-failure');
    const request = fetch;
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
        calls.push(url.split('/').at(-1) ?? '');
        if (url.endsWith('results.jsonl')) {
            return new Response(createStart({ roster: fleet, agentId: 'github-01', peerId: 'private-a', peerIds: ['private-b'] }));
        }
        return request(url);
    });
    vi.mocked(delay).mockImplementationOnce(async (_ms, _value, options) => {
        abort.abort();
        options?.signal?.throwIfAborted();
    });
    expect(await runTrial(config)).toMatchObject({ stage: 'cancelled', controllerSucceeded: false, cleanup: true });
    expect(calls).toEqual(['trial', 'results.jsonl']);
    const receipts = JSON.parse(await readFile(join(config.directory, 'receipts.json'), 'utf8'));
    expect(receipts).toMatchObject({ incomplete: true, ready: 1, passed: false });
});
