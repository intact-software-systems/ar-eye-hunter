import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    RtcTopologyReplayCursorCasInput,
    RtcTopologyReplayCursorSnapshot,
    RtcTopologyReplayEntryStep,
    RtcTopologyReplayPageInput,
    RtcTopologyReplayPageResult,
    RtcTopologyReplayPort
} from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-contracts.ts';
import type {
    RtcTopologyReplayDiagnosticsEvent,
    RtcTopologyReplayDiagnosticsSink
} from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-diagnostics.ts';
import {
    RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS,
    RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN,
    RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN,
    RTC_TOPOLOGY_REPLAY_PAGE_SIZE
} from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-policy.ts';
import type { RtcTopologyReplayServiceScheduler } from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-scheduler.ts';
import { RtcTopologyReplayService } from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-service.ts';
import type { RtcTopologyDeliveryLogEntry } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-contracts.ts';
import { RtcTopologyDeliveryLeaseLostError } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { RtcTopologyDeliveryCorruptionError } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-validation.ts';

const CONSUMER = '00000000-0000-4000-8000-000000000001';
const PUBLISHER_A = '00000000-0000-4000-8000-000000000002';
const PUBLISHER_B = '00000000-0000-4000-8000-000000000003';
const REPLAY_POLICY = {
    antiEntropyIntervalMs: RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS,
    pageSize: RTC_TOPOLOGY_REPLAY_PAGE_SIZE,
    maxPagesPerTurn: RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN,
    maxEntriesPerTurn: RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN
} as const;

describe('RtcTopologyReplayService', () => {
    let warnings: ReturnType<typeof captureWarnings>;
    beforeEach(() => {
        warnings = captureWarnings();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps duplicate notification and local-commit wakes single-flight', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const send = deferredEntryHandling();
        const service = replayService(repository, { entryStep: send.entryStep });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));

        service.wake('notification');
        await send.started;
        service.wake('notification');
        service.wake('local-commit');
        send.complete({ status: 'delivered' });
        await service.whenIdle();

        expect(send.maximumConcurrency()).toBe(1);
        expect(send.handledSequences()).toEqual([1]);
        expect(repository.cursor(PUBLISHER_A)).toBe(1);
        await service.stop();
    });

    it('holds early wakeups behind atomic startup cursor initialization', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const initialization = deferred<void>();
        repository.initializationBarrier = initialization.promise;
        const service = replayService(repository);

        const readiness = service.start();
        service.wake('notification');
        await Promise.resolve();
        expect(repository.discoverPublisherCallCount).toBe(0);

        initialization.resolve();
        await readiness;
        await service.whenIdle();
        expect(repository.discoverPublisherCallCount).toBeGreaterThan(0);
        await service.stop();
    });

    it('rotates publishers fairly and yields after ten pages or one thousand entries', async () => {
        const repository = new FakeReplayRepository({
            [PUBLISHER_A]: [],
            [PUBLISHER_B]: []
        });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.pagePublishers.length = 0;
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 600));
        repository.publish(PUBLISHER_B, entries(PUBLISHER_B, 600));

        service.wake('poll');
        await service.whenIdle();

        expect(repository.pagePublishers.slice(0, 10)).toEqual([
            PUBLISHER_A,
            PUBLISHER_B,
            PUBLISHER_A,
            PUBLISHER_B,
            PUBLISHER_A,
            PUBLISHER_B,
            PUBLISHER_A,
            PUBLISHER_B,
            PUBLISHER_A,
            PUBLISHER_B
        ]);
        expect(scheduler.yieldCount()).toBe(1);
        expect(repository.cursor(PUBLISHER_A)).toBe(600);
        expect(repository.cursor(PUBLISHER_B)).toBe(600);
        await service.stop();
    });

    it('advances only through the contiguous predecessor of a send failure', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const service = replayService(repository, {
            entryStep: {
                replay: async (entry) => entry.sequence === 2 ? { status: 'send-failed' } : { status: 'delivered' }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 3));

        service.wake('notification');
        await service.whenIdle();

        expect(repository.cursor(PUBLISHER_A)).toBe(1);
        await service.stop();
    });

    it('retries from the durable cursor after a compare-and-set conflict', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const handledSequences: number[] = [];
        const service = replayService(repository, {
            entryStep: {
                replay: async (entry) => {
                    handledSequences.push(entry.sequence);
                    return { status: 'delivered' };
                }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        repository.cursorCasConflictsRemaining = 1;

        service.wake('notification');
        await service.whenIdle();
        expect(repository.cursor(PUBLISHER_A)).toBe(0);

        service.wake('poll');
        await service.whenIdle();
        expect(handledSequences).toEqual([1, 1]);
        expect(repository.cursor(PUBLISHER_A)).toBe(1);
        await service.stop();
    });

    it('stalls the corrupt entry without advancing its durable cursor', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const service = replayService(repository, {
            entryStep: {
                replay: async () => {
                    throw new RtcTopologyDeliveryCorruptionError('corrupt durable reference');
                }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));

        service.wake('poll');
        await service.whenIdle();

        expect(repository.cursor(PUBLISHER_A)).toBe(0);
        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain(PUBLISHER_A);
        expect(warnings.lines()[0]).toContain('corrupt durable reference');
        await service.stop();
    });

    it('acknowledges no-local-recipient as successful replay', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const service = replayService(repository, {
            entryStep: { replay: async () => ({ status: 'no-local-recipient' }) }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));

        service.wake('notification');
        await service.whenIdle();

        expect(repository.cursor(PUBLISHER_A)).toBe(1);
        await service.stop();
    });

    it('hydrates every captured local connection before advancing a retention gap to HEAD', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const hydratedSignals: AbortSignal[] = [];
        const service = replayService(repository, {
            hydrateGap: async (signal) => {
                hydratedSignals.push(signal);
            }
        });
        await service.start();
        repository.setGap(PUBLISHER_A, { cursorSequence: 0, retainedFromSequence: 4, headSequence: 5 });

        service.wake('poll');
        await service.whenIdle();

        expect(hydratedSignals).toHaveLength(1);
        expect(repository.cursor(PUBLISHER_A)).toBe(5);
        await service.stop();
    });

    it('leaves a retention-gap cursor unchanged when current-state hydration fails', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const hydratedSignals: AbortSignal[] = [];
        const service = replayService(repository, {
            hydrateGap: async (signal) => {
                hydratedSignals.push(signal);
                throw new Error('captured connection hydration failed');
            }
        });
        await service.start();
        repository.setGap(PUBLISHER_A, { cursorSequence: 0, retainedFromSequence: 4, headSequence: 5 });

        service.wake('poll');
        await service.whenIdle();

        expect(hydratedSignals).toHaveLength(1);
        expect(repository.cursor(PUBLISHER_A)).toBe(0);
        await service.stop();
    });

    it('skips a released publisher and drains the others in the same turn', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [], [PUBLISHER_B]: [] });
        repository.releasedPublishers.add(PUBLISHER_A);
        const events: RtcTopologyReplayDiagnosticsEvent[] = [];
        const service = replayService(repository, {
            diagnostics: (event) => events.push(event)
        });
        await service.start();
        repository.publish(PUBLISHER_B, entries(PUBLISHER_B, 1));

        service.wake('notification');
        await service.whenIdle();

        expect(repository.cursor(PUBLISHER_B)).toBe(1);
        expect(repository.pagePublishers).toEqual([PUBLISHER_B]);
        expect(events).not.toContainEqual(expect.objectContaining({ kind: 'drain', outcome: 'failed' }));
        await service.stop();
    });

    it('stops polling and reports typed lease loss', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const healthFailures: Error[] = [];
        const service = replayService(repository, {
            scheduler,
            onHealthFailure: (error) => healthFailures.push(error)
        });
        await service.start();
        repository.captureFailure = new RtcTopologyDeliveryLeaseLostError('consumer lease lost');

        service.wake('poll');
        await service.whenIdle();

        expect(healthFailures).toEqual([repository.captureFailure]);
        expect(scheduler.cancelled()).toBe(true);
        expect(warnings.lines()).toEqual([]);
    });

    it('logs one line naming the publisher and the error when a later turn fails, and the next wake runs a turn', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [], [PUBLISHER_B]: [] });
        const service = replayService(repository);
        await service.start();
        repository.publish(PUBLISHER_B, entries(PUBLISHER_B, 1));
        repository.captureFailures.set(PUBLISHER_B, new Error('capture refused'));

        service.wake('notification');
        await service.whenIdle();

        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain(PUBLISHER_B);
        expect(warnings.lines()[0]).toContain('capture refused');
        expect(warnings.lines()[0]).not.toContain(PUBLISHER_A);
        expect(repository.cursor(PUBLISHER_B)).toBe(0);

        repository.captureFailures.clear();
        service.wake('poll');
        await service.whenIdle();

        expect(repository.cursor(PUBLISHER_B)).toBe(1);
        expect(warnings.lines()).toHaveLength(1);
        await service.stop();
    });

    it('logs a failed publisher discovery as one line that names no publisher', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const service = replayService(repository);
        await service.start();
        repository.discoverFailure = new Error('discovery refused');

        service.wake('poll');
        await service.whenIdle();

        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain('before reading any publisher stream');
        expect(warnings.lines()[0]).toContain('discovery refused');
        expect(warnings.lines()[0]).not.toContain(PUBLISHER_A);
        await service.stop();
    });

    it('rejects start with the first turn error and logs nothing', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: entries(PUBLISHER_A, 1) });
        const failure = new Error('first capture refused');
        repository.captureFailures.set(PUBLISHER_A, failure);
        const service = replayService(repository);

        await expect(service.start()).rejects.toBe(failure);

        expect(warnings.lines()).toEqual([]);
        await service.stop();
    });

    it('logs nothing for a turn that shutdown aborts', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const hydrationStarted = deferred<void>();
        const service = replayService(repository, {
            hydrateGap: async (signal) => {
                hydrationStarted.resolve();
                await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
                throw new Error('hydration aborted');
            }
        });
        await service.start();
        repository.setGap(PUBLISHER_A, { cursorSequence: 0, retainedFromSequence: 4, headSequence: 5 });
        service.wake('poll');
        await hydrationStarted.promise;

        await service.stop();

        expect(warnings.lines()).toEqual([]);
    });

    it('logs nothing for an entry step that throws because shutdown aborted it', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const handlingStarted = deferred<void>();
        const service = replayService(repository, {
            entryStep: {
                replay: async (_entry, _databaseNowEpochMs, signal) => {
                    handlingStarted.resolve();
                    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
                    throw new Error('entry handling aborted');
                }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        service.wake('notification');
        await handlingStarted.promise;

        await service.stop();

        expect(warnings.lines()).toEqual([]);
    });

    it('logs a throwing entry step in the first turn while start still resolves', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: entries(PUBLISHER_A, 1) });
        const service = replayService(repository, {
            entryStep: {
                replay: async () => {
                    throw new Error('entry refused');
                }
            }
        });

        await expect(service.start()).resolves.toBeUndefined();

        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain(`handling an entry from publisher stream ${PUBLISHER_A}`);
        expect(warnings.lines()[0]).toContain('entry refused');
        await service.stop();
    });

    it('writes one line, the cursor error, when the advance after an entry failure throws', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const service = replayService(repository, {
            entryStep: {
                replay: async (entry) => {
                    if (entry.sequence === 2) {
                        throw new Error('entry refused');
                    }
                    return { status: 'delivered' };
                }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 2));
        repository.cursorCasFailure = new Error('cursor write refused');

        service.wake('notification');
        await service.whenIdle();

        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain(`reading publisher stream ${PUBLISHER_A}`);
        expect(warnings.lines()[0]).toContain('cursor write refused');
        expect(warnings.lines()[0]).not.toContain('entry refused');
        await service.stop();
    });

    it('logs a publisher that keeps failing at once, then at most once a minute', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused'));

        await runTurn(service);
        expect(warnings.lines()).toHaveLength(1);

        for (let second = 1; second <= 60; second += 1) {
            scheduler.advance(1_000);
            await runTurn(service);
        }
        expect(warnings.lines()).toHaveLength(1);

        scheduler.advance(1);
        await runTurn(service);
        expect(warnings.lines()).toHaveLength(2);
        expect(warnings.lines()[1]).toContain(PUBLISHER_A);
        await service.stop();
    });

    it('logs a second publisher failing in the same minute at once', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [], [PUBLISHER_B]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        repository.captureFailures.set(PUBLISHER_A, new Error('capture A refused'));
        await runTurn(service);

        scheduler.advance(1_000);
        repository.captureFailures.delete(PUBLISHER_A);
        repository.publish(PUBLISHER_B, entries(PUBLISHER_B, 1));
        repository.captureFailures.set(PUBLISHER_B, new Error('capture B refused'));
        await runTurn(service);

        expect(warnings.lines()).toHaveLength(2);
        expect(warnings.lines()[0]).toContain(PUBLISHER_A);
        expect(warnings.lines()[1]).toContain(PUBLISHER_B);
        await service.stop();
    });

    it('logs a failure after a successful turn for the same publisher at once', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused'));
        await runTurn(service);

        scheduler.advance(1_000);
        repository.captureFailures.clear();
        await runTurn(service);
        expect(repository.cursor(PUBLISHER_A)).toBe(1);

        scheduler.advance(1_000);
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused again'));
        await runTurn(service);

        expect(warnings.lines()).toHaveLength(2);
        expect(warnings.lines()[1]).toContain('capture refused again');
        await service.stop();
    });

    it('logs a failure at once after the same publisher answers caught-up', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused'));
        await runTurn(service);

        scheduler.advance(1_000);
        repository.captureFailures.clear();
        await runTurn(service);

        scheduler.advance(1_000);
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused again'));
        await runTurn(service);

        expect(warnings.lines()).toHaveLength(2);
        expect(warnings.lines()[1]).toContain('capture refused again');
        await service.stop();
    });

    it('keeps a failing publisher silent inside the minute while another publisher succeeds', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [], [PUBLISHER_B]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        repository.captureFailures.set(PUBLISHER_A, new Error('capture A refused'));
        await runTurn(service);

        scheduler.advance(1_000);
        repository.publish(PUBLISHER_B, entries(PUBLISHER_B, 1));
        await runTurn(service);
        expect(repository.cursor(PUBLISHER_B)).toBe(1);

        scheduler.advance(1_000);
        await runTurn(service);

        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain(PUBLISHER_A);
        await service.stop();
    });

    it('keys a failed discovery apart from publishers and clears it when discovery succeeds', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, { scheduler });
        await service.start();
        repository.discoverFailure = new Error('discovery refused');
        await runTurn(service);

        scheduler.advance(1_000);
        repository.discoverFailure = undefined;
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused'));
        await runTurn(service);

        scheduler.advance(1_000);
        repository.discoverFailure = new Error('discovery refused again');
        await runTurn(service);

        expect(warnings.lines()).toHaveLength(3);
        expect(warnings.lines()[0]).toContain('discovery refused');
        expect(warnings.lines()[1]).toContain(PUBLISHER_A);
        expect(warnings.lines()[2]).toContain('discovery refused again');
        await service.stop();
    });

    it('shares the once-a-minute note between an entry failure and a turn failure on one publisher', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const service = replayService(repository, {
            scheduler,
            entryStep: {
                replay: async () => {
                    throw new Error('entry refused');
                }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        await runTurn(service);

        scheduler.advance(1_000);
        repository.captureFailures.set(PUBLISHER_A, new Error('capture refused'));
        await runTurn(service);

        expect(warnings.lines()).toHaveLength(1);
        expect(warnings.lines()[0]).toContain('entry refused');
        await service.stop();
    });

    it('aborts and drains in-flight entry handling before shutdown completes', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const scheduler = fakeScheduler();
        const handlingStarted = deferred<void>();
        let handlingObservedAbort = false;
        const service = replayService(repository, {
            scheduler,
            entryStep: {
                replay: async (_entry, _databaseNowEpochMs, signal) => {
                    handlingStarted.resolve();
                    await new Promise<void>((resolve) => {
                        signal.addEventListener(
                            'abort',
                            () => {
                                handlingObservedAbort = true;
                                resolve();
                            },
                            { once: true }
                        );
                    });
                    return { status: 'send-failed' };
                }
            }
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));
        service.wake('notification');
        await handlingStarted.promise;

        await service.stop();

        expect(handlingObservedAbort).toBe(true);
        expect(scheduler.cancelled()).toBe(true);
        expect(repository.cursor(PUBLISHER_A)).toBe(0);
        service.wake('poll');
        await service.whenIdle();
        expect(repository.cursor(PUBLISHER_A)).toBe(0);
    });

    it('reports bounded wake, drain, entry, and cursor outcomes without identifiers', async () => {
        const repository = new FakeReplayRepository({ [PUBLISHER_A]: [] });
        const events: RtcTopologyReplayDiagnosticsEvent[] = [];
        const service = replayService(repository, {
            diagnostics: (event) => events.push(event)
        });
        await service.start();
        repository.publish(PUBLISHER_A, entries(PUBLISHER_A, 1));

        service.wake('local-commit');
        await service.whenIdle();

        expect(events).toContainEqual({ kind: 'wake', source: 'startup' });
        expect(events).toContainEqual({ kind: 'wake', source: 'local-commit' });
        expect(events).toContainEqual({ kind: 'entry', outcome: 'delivered' });
        expect(events).toContainEqual({ kind: 'cursor', outcome: 'advanced' });
        expect(events).toContainEqual(
            expect.objectContaining({
                kind: 'drain',
                outcome: 'caught-up',
                entryCount: 1,
                maxLagEntries: 1
            })
        );
        expect(JSON.stringify(events)).not.toContain(CONSUMER);
        expect(JSON.stringify(events)).not.toContain(PUBLISHER_A);
        await service.stop();
    });
});

function replayService(
    repository: FakeReplayRepository,
    options: Readonly<{
        entryStep?: RtcTopologyReplayEntryStep;
        hydrateGap?: (signal: AbortSignal) => Promise<void>;
        scheduler?: RtcTopologyReplayServiceScheduler;
        onHealthFailure?: (error: Error) => void;
        diagnostics?: RtcTopologyReplayDiagnosticsSink;
    }> = {}
) {
    return new RtcTopologyReplayService({
        consumerStreamId: CONSUMER,
        repository,
        entryStep: options.entryStep ?? { replay: async () => ({ status: 'delivered' }) },
        hydrateGap: options.hydrateGap ?? (async () => undefined),
        policy: REPLAY_POLICY,
        scheduler: options.scheduler,
        onHealthFailure: options.onHealthFailure ?? (() => undefined),
        diagnostics: options.diagnostics
    });
}

class FakeReplayRepository implements RtcTopologyReplayPort {
    readonly pagePublishers: string[] = [];
    readonly releasedPublishers = new Set<string>();
    readonly captureFailures = new Map<string, Error>();
    captureFailure: Error | undefined;
    discoverFailure: Error | undefined;
    cursorCasFailure: Error | undefined;
    cursorCasConflictsRemaining = 0;
    initializationBarrier = Promise.resolve();
    discoverPublisherCallCount = 0;
    readonly #entries = new Map<string, readonly RtcTopologyDeliveryLogEntry[]>();
    readonly #cursors = new Map<string, number>();
    readonly #gaps = new Map<string, Readonly<{ cursorSequence: number; retainedFromSequence: number; headSequence: number; }>>();

    constructor(
        entriesByPublisher: Readonly<Record<string, readonly RtcTopologyDeliveryLogEntry[]>>
    ) {
        this.#entries.set(CONSUMER, []);
        this.#cursors.set(CONSUMER, 0);
        for (const [publisherStreamId, publisherEntries] of Object.entries(entriesByPublisher)) {
            this.#entries.set(publisherStreamId, publisherEntries);
            this.#cursors.set(publisherStreamId, 0);
        }
    }

    async initializeConsumer(): Promise<readonly RtcTopologyReplayCursorSnapshot[]> {
        await this.initializationBarrier;
        return this.snapshots();
    }

    discoverPublishers(): Promise<readonly RtcTopologyReplayCursorSnapshot[]> {
        this.discoverPublisherCallCount += 1;
        if (this.discoverFailure) {
            return Promise.reject(this.discoverFailure);
        }
        return Promise.resolve(this.snapshots());
    }

    capturePage(input: RtcTopologyReplayPageInput): Promise<RtcTopologyReplayPageResult> {
        if (this.releasedPublishers.has(input.publisherStreamId)) {
            return Promise.resolve({ status: 'released' });
        }
        const failure = this.captureFailures.get(input.publisherStreamId) ?? this.captureFailure;
        if (failure) {
            return Promise.reject(failure);
        }
        const gap = this.#gaps.get(input.publisherStreamId);
        if (gap) {
            this.pagePublishers.push(input.publisherStreamId);
            return Promise.resolve({
                status: 'gap',
                cursorSequence: gap.cursorSequence,
                retainedFromSequence: gap.retainedFromSequence,
                capturedHeadSequence: gap.headSequence,
                databaseNowEpochMs: 1_000
            });
        }
        const cursor = this.cursor(input.publisherStreamId);
        const publisherEntries = this.#entries.get(input.publisherStreamId) ?? [];
        const headSequence = publisherEntries.length;
        if (cursor === headSequence) {
            return Promise.resolve({
                status: 'caught-up',
                cursorSequence: cursor,
                retainedFromSequence: 1,
                capturedHeadSequence: headSequence,
                databaseNowEpochMs: 1_000
            });
        }
        this.pagePublishers.push(input.publisherStreamId);
        const page = publisherEntries.slice(cursor, cursor + input.pageSize);
        return Promise.resolve({
            status: 'page',
            expectedCursorSequence: cursor,
            retainedFromSequence: 1,
            capturedHeadSequence: headSequence,
            databaseNowEpochMs: 1_000,
            entries: page,
            hasMore: page.at(-1)!.sequence < headSequence
        });
    }

    compareAndSetCursor(input: RtcTopologyReplayCursorCasInput) {
        if (this.cursorCasFailure) {
            return Promise.reject(this.cursorCasFailure);
        }
        const currentSequence = this.#cursors.get(input.publisherStreamId);
        if (currentSequence === undefined) {
            return Promise.resolve({ status: 'missing' } as const);
        }
        if (this.cursorCasConflictsRemaining > 0) {
            this.cursorCasConflictsRemaining -= 1;
            return Promise.resolve({ status: 'conflict', currentSequence } as const);
        }
        if (currentSequence !== input.expectedSequence) {
            return Promise.resolve({ status: 'conflict', currentSequence } as const);
        }
        this.#cursors.set(input.publisherStreamId, input.nextSequence);
        const gap = this.#gaps.get(input.publisherStreamId);
        if (gap && input.nextSequence === gap.headSequence) {
            this.#gaps.delete(input.publisherStreamId);
        }
        return Promise.resolve({ status: 'advanced' } as const);
    }

    cursor(publisherStreamId: string): number {
        const cursor = this.#cursors.get(publisherStreamId);
        if (cursor === undefined) {
            throw new Error(`Missing fake cursor ${publisherStreamId}`);
        }
        return cursor;
    }

    setGap(
        publisherStreamId: string,
        gap: Readonly<{ cursorSequence: number; retainedFromSequence: number; headSequence: number; }>
    ) {
        this.#gaps.set(publisherStreamId, gap);
        this.#cursors.set(publisherStreamId, gap.cursorSequence);
    }

    publish(publisherStreamId: string, publisherEntries: readonly RtcTopologyDeliveryLogEntry[]) {
        this.#entries.set(publisherStreamId, publisherEntries);
    }

    private snapshots(): readonly RtcTopologyReplayCursorSnapshot[] {
        return [...this.#entries.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([publisherStreamId, publisherEntries]) => ({
                consumerStreamId: CONSUMER,
                publisherStreamId,
                headSequence: this.#gaps.get(publisherStreamId)?.headSequence ?? publisherEntries.length,
                retainedFromSequence: this.#gaps.get(publisherStreamId)?.retainedFromSequence ?? 1,
                lastProcessedSequence: this.cursor(publisherStreamId),
                cursorUpdatedAtEpochMs: 1_000,
                publisherLeaseExpiresAtEpochMs: 31_000
            }));
    }
}

function entries(publisherStreamId: string, count: number): readonly RtcTopologyDeliveryLogEntry[] {
    return Array.from({ length: count }, (_, index) => ({
        publisherStreamId,
        sequence: index + 1,
        groupRef: {
            applicationId: 'replay-app',
            workspaceId: 'replay-workspace',
            groupId: `group-${index + 1}`
        },
        publicationId: `publication-${index + 1}`,
        outboxKey: {
            topicId: 'app-outbox.rtc-topology',
            resourceId: `resource-${index + 1}`,
            contextId: `context-${index + 1}`
        },
        retainUntilEpochMs: 86_401_000,
        insertedAtEpochMs: 1_000
    }));
}

function captureWarnings() {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    return {
        lines: () => warn.mock.calls.map((call) => call.join(' '))
    };
}

async function runTurn(service: RtcTopologyReplayService): Promise<void> {
    service.wake('poll');
    await service.whenIdle();
}

function fakeScheduler(): RtcTopologyReplayServiceScheduler & {
    yieldCount(): number;
    cancelled(): boolean;
    advance(ms: number): void;
} {
    let yields = 0;
    let isCancelled = false;
    let nowMs = 1_000_000;
    return {
        nowMs: () => nowMs,
        advance: (ms) => {
            nowMs += ms;
        },
        repeat: () => () => {
            isCancelled = true;
        },
        yield: async () => {
            yields += 1;
        },
        yieldCount: () => yields,
        cancelled: () => isCancelled
    };
}

function deferredEntryHandling() {
    let complete: (
        result: Awaited<ReturnType<RtcTopologyReplayEntryStep['replay']>>
    ) => void = () => undefined;
    let start: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
        start = resolve;
    });
    const result = new Promise<Awaited<ReturnType<RtcTopologyReplayEntryStep['replay']>>>(
        (resolve) => {
            complete = resolve;
        }
    );
    let concurrency = 0;
    let maximumConcurrency = 0;
    const handledSequences: number[] = [];
    return {
        entryStep: {
            replay: async (entry: RtcTopologyDeliveryLogEntry) => {
                concurrency += 1;
                maximumConcurrency = Math.max(maximumConcurrency, concurrency);
                handledSequences.push(entry.sequence);
                start();
                const handled = await result;
                concurrency -= 1;
                return handled;
            }
        },
        started,
        complete,
        maximumConcurrency: () => maximumConcurrency,
        handledSequences: () => handledSequences
    };
}

function deferred<T>() {
    let resolve: (value: T | PromiseLike<T>) => void = () => undefined;
    const promise = new Promise<T>((complete) => {
        resolve = complete;
    });
    return { promise, resolve };
}
