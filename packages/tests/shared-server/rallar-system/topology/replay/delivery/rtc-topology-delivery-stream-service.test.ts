import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Timers } from '@shared/resilience/timers.ts';

import type {
    RtcTopologyDeliveryStream,
    RtcTopologyDeliveryStreamLeaseRenewalResult,
    RtcTopologyDeliveryStreamRegistrationResult
} from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-contracts.ts';
import {
    RtcTopologyDeliveryDatabaseUnreachableError,
    RtcTopologyDeliveryLeaseLostError,
    RtcTopologyDeliveryStreamService,
    type RtcTopologyDeliveryReachability,
    type RtcTopologyDeliveryStreamMaintenancePort,
    type RtcTopologyDeliveryStreamScheduler
} from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import apiDefaults from '../../../../../../../apps/api-v1/resources/configuration/defaults-config.json' with { type: 'json' };

const { heartbeatIntervalMs: HEARTBEAT, leaseDurationMs: LEASE, compactionIntervalMs: COMPACTION } = apiDefaults.topology.delivery;
const STREAM_ID = '00000000-0000-4000-8000-000000000001';
const DELIVERY_POLICY = {
    heartbeatIntervalMs: HEARTBEAT,
    leaseDurationMs: LEASE,
    compactionIntervalMs: COMPACTION,
    compactionPageSize: apiDefaults.topology.delivery.compactionPageSize,
    consumerRetentionMs: apiDefaults.topology.delivery.consumerRetentionMs,
    streamRetirement: {
        retireAfterLapseMs: 3_000,
        holderRetentionCapMs: 7_000,
        holdingRows: {
            namespace: 'holding-rows',
            keyPrefixBeforeStreamId: 'held-by=',
            keyPrefixAfterStreamId: '/',
            keyPrefixEndAfterStreamId: '0'
        }
    }
} as const;

interface DeliveryRepositoryCalls {
    readonly registerStream: Array<Parameters<RtcTopologyDeliveryStreamMaintenancePort['registerStream']>[0]>;
    readonly renewStreamLease: Array<Parameters<RtcTopologyDeliveryStreamMaintenancePort['renewStreamLease']>[0]>;
    readonly compactExpiredEntries: Array<Parameters<RtcTopologyDeliveryStreamMaintenancePort['compactExpiredEntries']>[0]>;
    readonly retireExpiredConsumerCursors: Array<Parameters<RtcTopologyDeliveryStreamMaintenancePort['retireExpiredConsumerCursors']>[0]>;
    readonly retireEmptyStreams: Array<Parameters<RtcTopologyDeliveryStreamMaintenancePort['retireEmptyStreams']>[0]>;
}

interface RecordingDeliveryRepository extends RtcTopologyDeliveryStreamMaintenancePort {
    readonly calls: DeliveryRepositoryCalls;
}

interface UnderLimitRun {
    readonly timers: ManualTimers;
    readonly scheduler: ReturnType<typeof createScheduler>;
    readonly healthFailures: readonly Error[];
    readonly warnings: readonly string[];
    renewal: () => Promise<RtcTopologyDeliveryStreamLeaseRenewalResult>;
    heartbeatAt(atMs: number): Promise<void>;
    advance(toMs: number): Promise<void>;
}

interface ManualTimers extends Timers {
    advanceTo(nowMs: number): void;
    pendingDueTimes(): readonly number[];
}

describe('RTC topology delivery stream service', () => {
    it('registers before scheduling database-time heartbeat and bounded compaction', async () => {
        const events: string[] = [];
        const repository = createRepository({
            registerStream: async () => {
                events.push('registered');
                return { status: 'registered', stream: registeredStream() };
            }
        });
        const scheduler = createScheduler(events);
        const service = new RtcTopologyDeliveryStreamService({
            streamId: STREAM_ID,
            repository,
            policy: DELIVERY_POLICY,
            scheduler,
            timers: createTimers(),
            onHealthFailure: () => undefined
        });

        await service.start();

        expect(repository.calls.registerStream).toEqual([
            {
                streamId: STREAM_ID,
                leaseDurationMs: LEASE
            }
        ]);
        expect(events).toEqual([
            'registered',
            `scheduled:${HEARTBEAT}`,
            `scheduled:${COMPACTION}`
        ]);

        await scheduler.run(HEARTBEAT);
        await scheduler.run(COMPACTION);

        expect(repository.calls.renewStreamLease).toEqual([
            {
                streamId: STREAM_ID,
                leaseDurationMs: LEASE
            }
        ]);
        expect(repository.calls.compactExpiredEntries).toEqual([
            { pageSize: apiDefaults.topology.delivery.compactionPageSize }
        ]);
        expect(repository.calls.retireExpiredConsumerCursors).toEqual([
            {
                retentionMs: apiDefaults.topology.delivery.consumerRetentionMs,
                pageSize: apiDefaults.topology.delivery.compactionPageSize
            }
        ]);
        expect(repository.calls.retireEmptyStreams).toEqual([
            {
                pageSize: apiDefaults.topology.delivery.compactionPageSize,
                retireAfterLapseMs: 3_000,
                holderRetentionCapMs: 7_000,
                holdingRows: {
                    namespace: 'holding-rows',
                    keyPrefixBeforeStreamId: 'held-by=',
                    keyPrefixAfterStreamId: '/',
                    keyPrefixEndAfterStreamId: '0'
                }
            }
        ]);
    });

    it('fails readiness when the process stream identity is already owned', async () => {
        const scheduler = createScheduler([]);
        const repository = createRepository({
            registerStream: async () => ({ status: 'conflict' })
        });
        const healthFailures: Error[] = [];
        const service = new RtcTopologyDeliveryStreamService({
            streamId: STREAM_ID,
            repository,
            policy: DELIVERY_POLICY,
            scheduler,
            timers: createTimers(),
            onHealthFailure: (error) => healthFailures.push(error)
        });

        await expect(service.start()).rejects.toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
        expect(scheduler.scheduledIntervals()).toEqual([]);
        expect(healthFailures).toEqual([]);
    });

    it('stops both loops and reports typed health failure after lease loss', async () => {
        const events: string[] = [];
        const scheduler = createScheduler(events);
        const repository = createRepository({
            renewStreamLease: async () => ({ status: 'lease-lost' })
        });
        const healthFailures: Error[] = [];
        const service = new RtcTopologyDeliveryStreamService({
            streamId: STREAM_ID,
            repository,
            policy: DELIVERY_POLICY,
            scheduler,
            timers: createTimers(),
            onHealthFailure: (error) => healthFailures.push(error)
        });
        await service.start();

        await scheduler.run(HEARTBEAT);

        expect(healthFailures).toHaveLength(1);
        expect(healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
        expect(scheduler.cancelledIntervals()).toEqual([
            HEARTBEAT,
            COMPACTION
        ]);
        await scheduler.run(COMPACTION);
        expect(repository.calls.compactExpiredEntries).toEqual([]);
    });

    it('makes stop idempotent and prevents later scheduled maintenance', async () => {
        const scheduler = createScheduler([]);
        const repository = createRepository();
        const service = new RtcTopologyDeliveryStreamService({
            streamId: STREAM_ID,
            repository,
            policy: DELIVERY_POLICY,
            scheduler,
            timers: createTimers(),
            onHealthFailure: () => undefined
        });
        await service.start();

        service.stop();
        service.stop();
        await scheduler.run(HEARTBEAT);
        await scheduler.run(COMPACTION);

        expect(repository.calls.renewStreamLease).toEqual([]);
        expect(repository.calls.compactExpiredEntries).toEqual([]);
    });

    describe('local lease deadline', () => {
        it('holds no valid lease from the deadline on, before the overdue timer runs', async () => {
            const timers = createTimers();
            let nowMs = 0;
            const scheduler = createScheduler([]);
            const service = createService({
                repository: createRepository(),
                scheduler,
                timers: { schedule: timers.schedule, nowMs: () => nowMs },
                healthFailures: []
            });
            expect(service.hasValidLease()).toBe(false);
            await service.start();
            nowMs = HEARTBEAT;
            await scheduler.run(HEARTBEAT);

            nowMs = HEARTBEAT + LEASE - 1;
            expect(service.hasValidLease()).toBe(true);
            nowMs += 1;
            expect(service.hasValidLease()).toBe(false);
        });

        it('holds no valid lease once a renewal was refused, whatever its own clock says', async () => {
            const scheduler = createScheduler([]);
            const service = createService({
                repository: createRepository({ renewStreamLease: async () => ({ status: 'lease-lost' }) }),
                scheduler,
                timers: createTimers(),
                healthFailures: []
            });
            await service.start();
            expect(service.hasValidLease()).toBe(true);

            await scheduler.run(HEARTBEAT);

            expect(service.hasValidLease()).toBe(false);
        });

        it('fences at the last answered renewal send plus the lease when a later renewal never answers', async () => {
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const renewals = [renewedAnswer(), new Promise<RtcTopologyDeliveryStreamLeaseRenewalResult>(() => undefined)];
            const repository = createRepository({ renewStreamLease: renewInOrder(renewals) });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });
            await service.start();

            timers.advanceTo(10_000);
            await scheduler.run(HEARTBEAT);
            timers.advanceTo(20_000);
            void scheduler.run(HEARTBEAT);
            timers.advanceTo(10_000 + LEASE - 1);

            expect(healthFailures).toEqual([]);

            timers.advanceTo(10_000 + LEASE);

            expect(healthFailures).toHaveLength(1);
            expect(healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
            expect(healthFailures[0]?.message).toContain('own clock');
            expect(scheduler.cancelledIntervals()).toEqual([HEARTBEAT, COMPACTION]);
            await scheduler.run(HEARTBEAT);
            await scheduler.run(COMPACTION);
            expect(repository.calls.renewStreamLease).toHaveLength(2);
            expect(repository.calls.compactExpiredEntries).toEqual([]);
        });

        it('rejects a late success even when the deadline timer has not yet run', async () => {
            const timers = createTimers();
            const scheduler = createScheduler([]);
            let now = 0;
            const repository = createRepository({
                renewStreamLease: async () => {
                    now = LEASE;
                    return await renewedAnswer();
                }
            });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers: { ...timers, nowMs: () => now }, healthFailures });
            await service.start();
            now = HEARTBEAT;
            await scheduler.run(HEARTBEAT);
            expect(healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
            expect(timers.pendingDueTimes()).toEqual([]);
        });

        it('keeps the confirmed deadline on statement timeout and renews on the next heartbeat', async () => {
            const warnings = captureWarnings();
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const blocked = Promise.withResolvers<RtcTopologyDeliveryStreamLeaseRenewalResult>();
            const repository = createRepository({ renewStreamLease: renewInOrder([blocked.promise, renewedAnswer()]) });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });
            await service.start();

            timers.advanceTo(HEARTBEAT);
            const renewal = scheduler.run(HEARTBEAT);
            const cancelledAt = HEARTBEAT + apiDefaults.database.applicationPool.statementTimeoutMs;
            timers.advanceTo(cancelledAt);
            blocked.reject(statementTimeout());
            await renewal;
            expect(healthFailures).toEqual([]);
            expect(timers.pendingDueTimes()).toEqual([LEASE]);
            expect(warnings.join('\n')).toMatch(/heartbeat timed out.*confirmed lease/i);

            timers.advanceTo(cancelledAt + HEARTBEAT);
            await scheduler.run(HEARTBEAT);
            expect(timers.pendingDueTimes()).toEqual([cancelledAt + HEARTBEAT + LEASE]);
        });

        it('fences at the confirmed deadline after repeated statement timeouts', async () => {
            captureWarnings();
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const repository = createRepository({
                renewStreamLease: async () => {
                    if (timers.nowMs() === HEARTBEAT) {
                        return await renewedAnswer();
                    }
                    throw statementTimeout();
                }
            });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });
            await service.start();

            const deadline = HEARTBEAT + LEASE;
            for (let tick = HEARTBEAT; tick < deadline; tick += HEARTBEAT) {
                timers.advanceTo(tick);
                await scheduler.run(HEARTBEAT);
            }
            timers.advanceTo(deadline - 1);
            expect(healthFailures).toEqual([]);
            timers.advanceTo(deadline);
            expect(healthFailures).toHaveLength(1);
            expect(healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
        });

        it.each([
            new Error('database connection reset'),
            Object.assign(new Error('canceling statement due to user request'), { code: '57014', severity: 'ERROR' })
        ])('fences on renewal errors other than statement timeout (%s)', async (failure) => {
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const renewals = [Promise.reject<RtcTopologyDeliveryStreamLeaseRenewalResult>(failure)];
            const repository = createRepository({ renewStreamLease: renewInOrder(renewals) });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });
            await service.start();

            timers.advanceTo(HEARTBEAT);
            await scheduler.run(HEARTBEAT);
            timers.advanceTo(10 * LEASE);
            expect(healthFailures).toEqual([failure]);
            expect(scheduler.cancelledIntervals()).toEqual([HEARTBEAT, COMPACTION]);
        });

        it('moves the deadline with each answered renewal, counted from its send', async () => {
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const lateAnswer = Promise.withResolvers<RtcTopologyDeliveryStreamLeaseRenewalResult>();
            const renewals = [renewedAnswer(), renewedAnswer(), renewedAnswer(), lateAnswer.promise];
            const repository = createRepository({ renewStreamLease: renewInOrder(renewals) });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });
            await service.start();

            for (const sentAtMs of [10_000, 20_000, 30_000]) {
                timers.advanceTo(sentAtMs);
                await scheduler.run(HEARTBEAT);
            }
            timers.advanceTo(40_000);
            const lateRenewal = scheduler.run(HEARTBEAT);
            timers.advanceTo(55_000);
            lateAnswer.resolve({ status: 'renewed', stream: registeredStream() });
            await lateRenewal;

            expect(healthFailures).toEqual([]);
            expect(timers.pendingDueTimes()).toEqual([40_000 + LEASE]);

            timers.advanceTo(40_000 + LEASE - 1);
            expect(healthFailures).toEqual([]);
            timers.advanceTo(40_000 + LEASE);
            expect(healthFailures).toHaveLength(1);
        });

        it('fences once at resume after a suspension, and a later renewed answer does not revive it', async () => {
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const suspendedAnswer = Promise.withResolvers<RtcTopologyDeliveryStreamLeaseRenewalResult>();
            const renewals = [renewedAnswer(), suspendedAnswer.promise];
            const repository = createRepository({ renewStreamLease: renewInOrder(renewals) });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });
            await service.start();
            timers.advanceTo(10_000);
            await scheduler.run(HEARTBEAT);
            timers.advanceTo(20_000);
            const suspendedRenewal = scheduler.run(HEARTBEAT);

            timers.advanceTo(2 * LEASE);

            expect(healthFailures).toHaveLength(1);
            expect(healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);

            suspendedAnswer.resolve({ status: 'renewed', stream: registeredStream() });
            await suspendedRenewal;
            timers.advanceTo(3 * LEASE);
            await scheduler.run(HEARTBEAT);

            expect(healthFailures).toHaveLength(1);
            expect(timers.pendingDueTimes()).toEqual([]);
            expect(repository.calls.renewStreamLease).toHaveLength(2);
        });

        it('starts the first deadline at the registration send', async () => {
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const registration = Promise.withResolvers<RtcTopologyDeliveryStreamRegistrationResult>();
            const repository = createRepository({ registerStream: async () => await registration.promise });
            const healthFailures: Error[] = [];
            const service = createService({ repository, scheduler, timers, healthFailures });

            const readiness = service.start();
            timers.advanceTo(5_000);
            registration.resolve({ status: 'registered', stream: registeredStream() });
            await readiness;

            expect(timers.pendingDueTimes()).toEqual([LEASE]);
            timers.advanceTo(LEASE - 1);
            expect(healthFailures).toEqual([]);
            timers.advanceTo(LEASE);
            expect(healthFailures).toHaveLength(1);
            expect(healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
        });

        it('clears the deadline on stop', async () => {
            const timers = createTimers();
            const healthFailures: Error[] = [];
            const service = createService({
                repository: createRepository(),
                scheduler: createScheduler([]),
                timers,
                healthFailures
            });
            await service.start();
            expect(timers.pendingDueTimes()).toEqual([LEASE]);

            service.stop();
            timers.advanceTo(10 * LEASE);

            expect(timers.pendingDueTimes()).toEqual([]);
            expect(healthFailures).toEqual([]);
        });
    });

    describe('limit without a reachable database', () => {
        const LIMIT = 3 * HEARTBEAT;

        it('keeps the lease over a failed connection and renews once the database is back', async () => {
            const run = await startUnderLimit({ isReachable: () => run.timers.nowMs() !== HEARTBEAT });
            run.renewal = async () => await Promise.reject(connectionRefused());
            await run.heartbeatAt(HEARTBEAT);
            run.renewal = renewedAnswer;
            await run.heartbeatAt(2 * HEARTBEAT);
            await run.advance(HEARTBEAT + LIMIT);

            expect(run.healthFailures).toEqual([]);
            expect(run.service.hasValidLease()).toBe(true);
        });

        it.each([
            ['refuses connections', async () => await Promise.reject<never>(connectionRefused())],
            ['never answers', () => new Promise<never>(() => undefined)]
        ])('stops at the limit after the last confirmed renewal while the database %s', async (_name, renewal) => {
            const run = await startUnderLimit({ isReachable: () => false });
            run.renewal = renewal;
            await run.heartbeatAt(HEARTBEAT);
            await run.heartbeatAt(2 * HEARTBEAT);
            await run.advance(LIMIT - 1);
            expect(run.healthFailures).toEqual([]);

            await run.advance(LIMIT);

            expect(run.healthFailures).toHaveLength(1);
            expect(run.healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryDatabaseUnreachableError);
            expect(run.scheduler.cancelledIntervals()).toEqual([HEARTBEAT, COMPACTION]);
        });

        it('goes on when the database answers again right at the limit', async () => {
            const run = await startUnderLimit({ isReachable: () => run.timers.nowMs() >= LIMIT });
            run.renewal = async () => await Promise.reject(connectionRefused());
            await run.heartbeatAt(HEARTBEAT);
            await run.advance(LIMIT);

            expect(run.healthFailures).toEqual([]);
        });

        it('counts the limit from the last answered question when renewals failed long before it', async () => {
            const lastAnswer = 5 * HEARTBEAT;
            const run = await startUnderLimit({ isReachable: () => run.timers.nowMs() <= lastAnswer });
            run.renewal = async () => await Promise.reject(statementTimeout());
            for (let atMs = HEARTBEAT; atMs <= lastAnswer + HEARTBEAT; atMs += HEARTBEAT) {
                await run.heartbeatAt(atMs);
            }
            await run.advance(lastAnswer + LIMIT - 1);
            expect(run.healthFailures).toEqual([]);

            await run.advance(lastAnswer + LIMIT);

            expect(run.healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryDatabaseUnreachableError);
        });

        it('goes on when a renewal is confirmed while the question at the limit waits for its answer', async () => {
            const questionAtLimit = Promise.withResolvers<boolean>();
            const renewal = Promise.withResolvers<RtcTopologyDeliveryStreamLeaseRenewalResult>();
            const run = await startUnderLimit({
                isReachable: () => run.timers.nowMs() < LIMIT ? false : questionAtLimit.promise
            });
            run.renewal = () => renewal.promise;
            await run.heartbeatAt(HEARTBEAT);
            await run.advance(LIMIT);
            await run.advance(LIMIT + 1);
            renewal.resolve(await renewedAnswer());
            await settlePromises();

            questionAtLimit.resolve(false);
            await settlePromises();

            expect(run.healthFailures).toEqual([]);
            expect(run.service.hasValidLease()).toBe(true);
        });

        it.each([
            ['is armed', LIMIT - 1],
            ['waits for its question', LIMIT]
        ])('reports nothing after a stop while the limit %s', async (_name, stoppedAtMs) => {
            const questionAtLimit = Promise.withResolvers<boolean>();
            const run = await startUnderLimit({
                isReachable: () => run.timers.nowMs() < LIMIT ? false : questionAtLimit.promise
            });
            run.renewal = async () => await Promise.reject(connectionRefused());
            await run.heartbeatAt(HEARTBEAT);
            await run.advance(stoppedAtMs);

            run.service.stop();
            questionAtLimit.resolve(false);
            await run.advance(2 * LEASE);

            expect(run.healthFailures).toEqual([]);
            expect(run.timers.pendingDueTimes()).toEqual([]);
        });

        it.each([
            ['never answer', () => new Promise<never>(() => undefined)],
            ['time out', async () => await Promise.reject<never>(statementTimeout())],
            ['fail on a full disk', async () => await Promise.reject<never>(diskFull())]
        ])('ends the lease at the deadline of the last confirmed renewal while later ones %s and the database answers', async (_name, renewal) => {
            const run = await startUnderLimit({ isReachable: () => true });
            await run.heartbeatAt(HEARTBEAT);
            run.renewal = renewal;
            const deadline = HEARTBEAT + LEASE;
            for (let atMs = 2 * HEARTBEAT; atMs < deadline; atMs += HEARTBEAT) {
                await run.heartbeatAt(atMs);
            }
            await run.advance(deadline - 1);
            expect(run.healthFailures).toEqual([]);
            expect(run.service.hasValidLease()).toBe(true);

            run.timers.advanceTo(deadline);

            expect(run.service.hasValidLease()).toBe(false);
            expect(run.healthFailures).toHaveLength(1);
            expect(run.healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
        });

        it('stops at once on a refused renewal, also while the database answers', async () => {
            const run = await startUnderLimit({ isReachable: () => true });
            run.renewal = async () => ({ status: 'lease-lost' });
            await run.heartbeatAt(HEARTBEAT);

            expect(run.service.hasValidLease()).toBe(false);
            expect(run.healthFailures).toHaveLength(1);
            expect(run.healthFailures[0]).toBeInstanceOf(RtcTopologyDeliveryLeaseLostError);
        });

        it('names the code of the error in the warning of a failed renewal that keeps the lease', async () => {
            const run = await startUnderLimit({ isReachable: () => true });
            run.renewal = async () => await Promise.reject(new Error('The renewal failed', { cause: diskFull() }));
            await run.heartbeatAt(HEARTBEAT);

            expect(run.warnings).toEqual([expect.stringMatching(/heartbeat failed with 53100\. Keeping the confirmed lease/)]);
        });

        it('does not stop while renewals are confirmed, whatever the small query answers', async () => {
            const run = await startUnderLimit({ isReachable: () => false });
            for (let tick = 1; tick <= 10; tick += 1) {
                await run.heartbeatAt(tick * HEARTBEAT);
            }

            expect(run.healthFailures).toEqual([]);
        });

        it('still fences at once on any other renewal error', async () => {
            const failure = Object.assign(new Error('relation does not exist'), { code: '42P01' });
            const run = await startUnderLimit({ isReachable: () => true });
            run.renewal = async () => await Promise.reject(failure);
            await run.heartbeatAt(HEARTBEAT);

            expect(run.healthFailures).toEqual([failure]);
        });

        async function startUnderLimit({ isReachable }: { readonly isReachable: () => boolean | Promise<boolean>; }) {
            const warnings = captureWarnings();
            const timers = createTimers();
            const scheduler = createScheduler([]);
            const healthFailures: Error[] = [];
            const run: UnderLimitRun = {
                timers,
                scheduler,
                healthFailures,
                warnings,
                renewal: renewedAnswer,
                heartbeatAt: async (atMs: number) => {
                    timers.advanceTo(atMs);
                    void scheduler.run(HEARTBEAT);
                    await settlePromises();
                },
                advance: async (toMs: number) => {
                    timers.advanceTo(toMs);
                    await settlePromises();
                }
            };
            const service = createService({
                repository: createRepository({ renewStreamLease: async () => await run.renewal() }),
                scheduler,
                timers,
                healthFailures,
                reachability: { limitMs: LIMIT, isReachable: async () => await isReachable() }
            });
            await service.start();
            return Object.assign(run, { service });
        }
    });
});

function connectionRefused(): Error {
    return Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' });
}

function diskFull(): Error {
    return Object.assign(new Error('could not extend file: No space left on device'), { code: '53100', severity: 'ERROR' });
}

async function settlePromises(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
}

function createRepository(
    overrides: Partial<RtcTopologyDeliveryStreamMaintenancePort> = {}
): RecordingDeliveryRepository {
    const calls: DeliveryRepositoryCalls = {
        registerStream: [],
        renewStreamLease: [],
        compactExpiredEntries: [],
        retireExpiredConsumerCursors: [],
        retireEmptyStreams: []
    };
    return {
        calls,
        registerStream: async (input) => {
            calls.registerStream.push(input);
            return overrides.registerStream
                ? await overrides.registerStream(input)
                : { status: 'registered', stream: registeredStream() };
        },
        renewStreamLease: async (input) => {
            calls.renewStreamLease.push(input);
            return overrides.renewStreamLease
                ? await overrides.renewStreamLease(input)
                : { status: 'renewed', stream: registeredStream() };
        },
        compactExpiredEntries: async (input) => {
            calls.compactExpiredEntries.push(input);
            return overrides.compactExpiredEntries
                ? await overrides.compactExpiredEntries(input)
                : { scannedStreamCount: 1, deletedEntryCount: 0 };
        },
        retireExpiredConsumerCursors: async (input) => {
            calls.retireExpiredConsumerCursors.push(input);
            return overrides.retireExpiredConsumerCursors
                ? await overrides.retireExpiredConsumerCursors(input)
                : { deletedCursorCount: 0 };
        },
        retireEmptyStreams: async (input) => {
            calls.retireEmptyStreams.push(input);
            return overrides.retireEmptyStreams
                ? await overrides.retireEmptyStreams(input)
                : { deletedStreamCount: 0 };
        }
    };
}

function createService(
    service: Readonly<{
        repository: RtcTopologyDeliveryStreamMaintenancePort;
        scheduler: RtcTopologyDeliveryStreamScheduler;
        timers: Timers;
        healthFailures: Error[];
        reachability?: RtcTopologyDeliveryReachability;
    }>
): RtcTopologyDeliveryStreamService {
    return new RtcTopologyDeliveryStreamService({
        streamId: STREAM_ID,
        repository: service.repository,
        policy: DELIVERY_POLICY,
        scheduler: service.scheduler,
        timers: service.timers,
        reachability: service.reachability,
        onHealthFailure: (error) => service.healthFailures.push(error)
    });
}

function captureWarnings(): readonly string[] {
    const warnings: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...parts) => {
        warnings.push(parts.join(' '));
    });
    onTestFinished(() => warn.mockRestore());
    return warnings;
}

function statementTimeout(): Error {
    return Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014', severity: 'ERROR' });
}

function renewInOrder(
    answers: Array<Promise<RtcTopologyDeliveryStreamLeaseRenewalResult>>
): RtcTopologyDeliveryStreamMaintenancePort['renewStreamLease'] {
    return async () => {
        const answer = answers.shift();
        if (!answer) {
            throw new Error('A renewal the test did not expect was sent');
        }
        return await answer;
    };
}

async function renewedAnswer(): Promise<RtcTopologyDeliveryStreamLeaseRenewalResult> {
    return { status: 'renewed', stream: registeredStream() };
}

function registeredStream(): RtcTopologyDeliveryStream {
    return {
        streamId: STREAM_ID,
        headSequence: 0,
        retainedFromSequence: 1,
        leaseExpiresAtEpochMs: 31_000
    };
}

function createScheduler(events: string[]): RtcTopologyDeliveryStreamScheduler & {
    run(intervalMs: number): Promise<void>;
    scheduledIntervals(): readonly number[];
    cancelledIntervals(): readonly number[];
} {
    const tasks = new Map<number, () => Promise<void>>();
    const cancelled: number[] = [];
    return {
        repeat: (task, intervalMs) => {
            events.push(`scheduled:${intervalMs}`);
            tasks.set(intervalMs, task);
            return () => {
                if (!tasks.delete(intervalMs)) {
                    return;
                }
                cancelled.push(intervalMs);
            };
        },
        run: async (intervalMs) => {
            await tasks.get(intervalMs)?.();
        },
        scheduledIntervals: () => [...tasks.keys()],
        cancelledIntervals: () => cancelled
    };
}

/** A clock the test moves by hand: `advanceTo` runs each scheduled run whose due time it reaches, in due order. */
function createTimers(): ManualTimers {
    let nowMs = 0;
    const pending = new Map<number, { readonly dueMs: number; readonly run: () => void | Promise<void>; }>();
    let nextId = 0;
    return {
        nowMs: () => nowMs,
        schedule: (run, delayMs) => {
            const id = nextId++;
            pending.set(id, { dueMs: nowMs + delayMs, run });
            return () => {
                pending.delete(id);
            };
        },
        advanceTo: (targetMs) => {
            nowMs = targetMs;
            for (;;) {
                const due = [...pending.entries()]
                    .filter(([, timer]) => timer.dueMs <= targetMs)
                    .sort(([, left], [, right]) => left.dueMs - right.dueMs)[0];
                if (!due) {
                    return;
                }
                pending.delete(due[0]);
                void due[1].run();
            }
        },
        pendingDueTimes: () => [...pending.values()].map((timer) => timer.dueMs)
    };
}
