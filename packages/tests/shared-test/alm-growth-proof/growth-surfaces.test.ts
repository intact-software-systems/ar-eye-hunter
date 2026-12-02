import {
    describe,
    expect,
    it
} from 'vitest';

import { toServerWsQBoxALRuntimeStoreId } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { toALReceiptRecordNamespace } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import {
    GROWTH_SURFACES,
    GROWTH_SURVEY_SURFACE_IDS
} from '../../../shared-test/rallar-bb-test/alm/growth-proof/growth-surfaces.ts';
import {
    computeGrowthVerdict,
    type GrowthSamples
} from '../../../shared-test/rallar-bb-test/alm/growth-proof/growth-verdict.ts';
import { readMediumScaleChurnClientCount } from '../api-v1-recipe-test-fixture.ts';

const NO_SAMPLES: GrowthSamples = {
    postgres: [],
    'admin-system': [],
    'admin-queues': [],
    'admin-realtime': [],
    'api-heap': [],
    'process-rss': [],
    'browser-stats': []
};

describe('Growth surface classification', () => {
    it('classifies every surface of the growth survey, each with at least one reader', () => {
        const ids = GROWTH_SURFACES.map((surface) => surface.id);
        const names = GROWTH_SURFACES.map((surface) => surface.name);

        expect(new Set(names).size).toBe(names.length);
        expect(GROWTH_SURVEY_SURFACE_IDS).toHaveLength(75);
        expect(GROWTH_SURVEY_SURFACE_IDS.filter((id) => !ids.includes(id))).toEqual([]);
        expect(GROWTH_SURFACES.filter((surface) => surface.readers.length === 0)).toEqual([]);
    });

    it('keeps each runtime-state namespace with one surface, so a namespace has one class', () => {
        const namespaces = GROWTH_SURFACES.flatMap((surface) =>
            surface.readers
                .filter((reader) => reader.source === 'postgres' && reader.path[1] === 'byNamespace')
                .map((reader) => reader.path[2])
        );

        expect(new Set(namespaces).size).toBe(namespaces.length);
    });

    // A killed process's records stay until their socket generation's 30-day expiry while nothing ends them.
    it('classifies the socket holder records as kept beyond the run, for their generation\'s 30 days', () => {
        const holders = GROWTH_SURFACES.filter((surface) => surface.readers.some((reader) => reader.path.includes('client-state:ws-connection-holders')));

        expect(holders.map((surface) => surface.classification)).toEqual([
            { growthClass: 'ttl-beyond-run', ttlMs: 30 * 24 * 60 * 60 * 1_000 }
        ]);
    });

    it('guards the resource_inbox total against rows stamped never to expire', () => {
        const total = GROWTH_SURFACES.find((surface) => surface.id === 1);

        expect(total?.classification.growthClass).toBe('ttl-beyond-run');
        expect(total?.readers).toEqual([{
            source: 'postgres',
            path: ['resourceInbox', 'total'],
            absent: 'zero',
            neverExpiringPath: ['resourceInbox', 'neverExpireSettled']
        }]);
    });

    // An APP_INBOX fact is stamped never to expire until its finish gives it the retention expiry, so the facts in
    // flight at a sample come and go; only the settled rows say whether something never expires.
    it('passes the resource_inbox total while its in-flight facts come and go, and fails it when settled rows rise', () => {
        const total = GROWTH_SURFACES.find((surface) => surface.id === 1)!;
        const windowStartedAtEpochMs = 1_800_000_000_000;
        const toSamples = (settledAt: (sample: number) => number) =>
            Array.from({ length: 151 }, (_value, sample) => ({
                atEpochMs: windowStartedAtEpochMs + sample * 30_000,
                agentId: null,
                serviceId: null,
                value: {
                    resourceInbox: {
                        total: 1_000 + sample * 10,
                        neverExpire: (sample % 4) * 4 + settledAt(sample),
                        neverExpireSettled: settledAt(sample)
                    }
                } satisfies ApiJsonValue
            }));
        const computeOutcome = (settledAt: (sample: number) => number) =>
            computeGrowthVerdict({
                surveyedSurfaceIds: [1],
                surfaces: [total],
                run: {
                    windowStartedAtEpochMs,
                    workload: {
                        runner: 'passed',
                        manifestStartedAtEpochMs: windowStartedAtEpochMs,
                        manifestCompletedAtEpochMs: windowStartedAtEpochMs + 4_500_000,
                        manifestAgents: 15,
                        eventHistoryMaxEvents: 10_000,
                        groupCurrentSnapshotCacheMaxEntries: 32,
                        apiProcesses: 3,
                        churnStarted: 1,
                        churnPassed: 1,
                        churnFailedRunIds: []
                    }
                },
                samples: { ...NO_SAMPLES, postgres: toSamples(settledAt) }
            }).rows[0]?.outcome;

        expect(computeOutcome(() => 0)).toBe('pass');
        expect(computeOutcome((sample) => sample)).toBe('fail');
    });

    // An account is registered before its principal connects, so mid-iteration the auth users run ahead of the
    // principals; what bounds them is the accounts the run registered.
    it('bounds the auth users by the accounts the run registered, and the client ids by the usernames', () => {
        const authUsers = GROWTH_SURFACES.find((surface) => surface.readers.some((reader) => reader.path.includes('auth-users:by-username')))!;
        const windowStartedAtEpochMs = 1_800_000_000_000;
        const toWorkload = (churnStarted: number) => ({
            runner: 'passed' as const,
            manifestStartedAtEpochMs: windowStartedAtEpochMs,
            manifestCompletedAtEpochMs: windowStartedAtEpochMs + 4_500_000,
            manifestAgents: 15,
            eventHistoryMaxEvents: 10_000,
            groupCurrentSnapshotCacheMaxEntries: 32,
            apiProcesses: 3,
            churnStarted,
            churnPassed: churnStarted,
            churnFailedRunIds: []
        });
        // One iteration every 5 minutes registers its 100 accounts; the sample at :30 of each catches 5 not yet
        // connected, and `clientIdsAhead` adds client-id rows no username has.
        const toSamples = (clientIdsAhead: number) =>
            Array.from({ length: 151 }, (_value, sample) => {
                const iterations = Math.min(14, Math.floor(sample / 10) + 1);
                const usernames = 15 + iterations * 100;
                return {
                    atEpochMs: windowStartedAtEpochMs + sample * 30_000,
                    agentId: null,
                    serviceId: null,
                    value: {
                        runtimeState: {
                            byNamespace: {
                                'auth-users:by-username': usernames,
                                'auth-users:by-client-id': usernames + (sample === 100 ? clientIdsAhead : 0),
                                'client-state:principals': usernames - (sample % 10 === 1 ? 5 : 0)
                            }
                        }
                    } satisfies ApiJsonValue
                };
            });
        const computeOutcomes = (churnStarted: number, clientIdsAhead: number) =>
            computeGrowthVerdict({
                surveyedSurfaceIds: [authUsers.id],
                surfaces: [authUsers],
                run: { windowStartedAtEpochMs, workload: toWorkload(churnStarted) },
                samples: { ...NO_SAMPLES, postgres: toSamples(clientIdsAhead) }
            }).rows.filter((row) => row.surfaceId === authUsers.id).map((row) => row.outcome);

        expect(computeOutcomes(14, 0)).toEqual(['pass', 'pass']);
        expect(computeOutcomes(12, 0)).toEqual(['fail', 'fail']);
        expect(computeOutcomes(14, 1)).toEqual(['pass', 'fail']);
    });

    it('counts per churn iteration the clients the medium-scale churn recipe registers', () => {
        const authUsers = GROWTH_SURFACES.find((surface) => surface.readers.some((reader) => reader.path.includes('auth-users:by-username')));

        expect(authUsers?.classification).toMatchObject({
            entityCount: { source: 'registrations', principalsPerChurnIteration: readMediumScaleChurnClientCount() }
        });
    });

    // A durable outbound pair keeps a message's rows until its deadline when that is later than the row ttl, and a
    // WS_OUTBOX message's deadline is a day: the proof's probe found every sent, owner and ordering row stamped 24 h.
    it('bounds the server outbound admission rows by the day their WS_OUTBOX messages live, the inbound by the hour', () => {
        const toClassification = (namespace: string) =>
            GROWTH_SURFACES.find((surface) => surface.readers.some((reader) => reader.path.includes(namespace)))?.classification;

        expect(toClassification('server-ws-qbox:*:outbound:admission')).toEqual({
            growthClass: 'ttl-beyond-run',
            ttlMs: 86_400_000
        });
        expect(toClassification('server-ws-qbox:*:inbound:admission')).toEqual({
            growthClass: 'ttl-within-run',
            ttlMs: 3_600_000,
            sweepMs: 60_000
        });
    });

    // An unclassified runtime_state_store namespace fails the proof, and the sampler reads the record's rows under the
    // wildcard store name. The longest-lived row is a head opened with its deadline one 30-minute window out and ended
    // as late as the record allows, one grace after that deadline; its expiry is one more grace after the ending.
    it('bounds the server receipt record rows by the receipt window and its two graces', () => {
        const surface = GROWTH_SURFACES.find((candidate) => candidate.readers.some((reader) => reader.path.includes('server-ws-qbox:*:receipt:record')));

        expect(toALReceiptRecordNamespace(toServerWsQBoxALRuntimeStoreId('*'))).toBe('server-ws-qbox:*:receipt:record');
        expect(surface?.classification).toEqual({ growthClass: 'ttl-within-run', ttlMs: 1_860_000, sweepMs: 60_000 });
        expect(surface?.owner).toBe('packages/shared/alm/receipt-record/al-receipt-record.ts');
    });

    it('bounds a page\'s delivered markers at 256 per inbound store across its two stores', () => {
        const markers = GROWTH_SURFACES.find((surface) => surface.id === 49);

        expect(markers?.classification).toEqual({ growthClass: 'count-capped', cap: 512 });
    });

    it('bounds a page\'s held replies at the 512 entries of its delivery registry', () => {
        const held = GROWTH_SURFACES.find((surface) => surface.id === 83);

        expect(held?.classification).toEqual({ growthClass: 'count-capped', cap: 512 });
        expect(held?.readers.map((reader) => [reader.source, reader.path.join('.')])).toEqual([
            ['browser-stats', 'rallar.alm.repliesHeld']
        ]);
    });

    it('leaves a page\'s open reply waits unbounded by count, each ended only by its own timeout', () => {
        const waits = GROWTH_SURFACES.find((surface) => surface.id === 84);

        expect(waits?.classification).toMatchObject({ growthClass: 'unbounded' });
        expect(waits?.readers.map((reader) => [reader.source, reader.path.join('.')])).toEqual([
            ['browser-stats', 'rallar.alm.replyWaitsOpen']
        ]);
    });

    it('bounds a page\'s edge-order stores by their counts, and its open sends by each send\'s deadline', () => {
        const toDeclaration = (field: string) =>
            GROWTH_SURFACES.filter((surface) => surface.readers.some((reader) => reader.path.join('.') === `rallar.alm.edgeOrder.${field}`))
                .map((surface) => ({
                    id: surface.id,
                    classification: surface.classification,
                    readers: surface.readers.map((reader) => [reader.source, reader.path.join('.')])
                }));

        expect(toDeclaration('streams')).toEqual([{
            id: 85,
            classification: { growthClass: 'count-capped', cap: 256 },
            readers: [['browser-stats', 'rallar.alm.edgeOrder.streams']]
        }]);
        expect(toDeclaration('evictedStreams')).toEqual([{
            id: 86,
            classification: { growthClass: 'count-capped', cap: 256 },
            readers: [['browser-stats', 'rallar.alm.edgeOrder.evictedStreams']]
        }]);
        expect(toDeclaration('heldMessages')).toEqual([{
            id: 87,
            classification: { growthClass: 'count-capped', cap: 65_536 },
            readers: [['browser-stats', 'rallar.alm.edgeOrder.heldMessages']]
        }]);
        expect(toDeclaration('sendStreams')).toEqual([{
            id: 88,
            classification: { growthClass: 'count-capped', cap: 256 },
            readers: [['browser-stats', 'rallar.alm.edgeOrder.sendStreams']]
        }]);
        expect(toDeclaration('openSends')).toEqual([{
            id: 89,
            classification: { growthClass: 'ttl-within-run', ttlMs: 30_000, sweepMs: 0 },
            readers: [['browser-stats', 'rallar.alm.edgeOrder.openSends']]
        }]);
    });

    it('passes a page\'s edge-order streams at the 256 it follows, and fails them one above', () => {
        const streams = GROWTH_SURFACES.find((surface) => surface.id === 85)!;
        const windowStartedAtEpochMs = 1_800_000_000_000;
        // One agent reporting every 30 s for 20 minutes; its last reading is `lastFollowed`.
        const toSamples = (lastFollowed: number) =>
            Array.from({ length: 41 }, (_value, sample) => ({
                atEpochMs: windowStartedAtEpochMs + sample * 30_000,
                agentId: 'controller-01',
                serviceId: null,
                value: { rallar: { alm: { edgeOrder: { streams: sample === 40 ? lastFollowed : sample * 6 } } } } satisfies ApiJsonValue
            }));
        const computeRow = (lastFollowed: number) =>
            computeGrowthVerdict({
                surveyedSurfaceIds: [streams.id],
                surfaces: [streams],
                run: { windowStartedAtEpochMs, workload: null },
                samples: { ...NO_SAMPLES, 'browser-stats': toSamples(lastFollowed) }
            }).rows[0]!;

        expect([computeRow(256).outcome, computeRow(256).bound]).toEqual(['pass', '≤ 256']);
        expect(computeRow(257).outcome).toBe('fail');
    });

    describe('group current-snapshot and membership caches', () => {
        const audience = GROWTH_SURFACES.filter((surface) => [20, 21, 92].includes(surface.id));
        const windowStartedAtEpochMs = 1_800_000_000_000;
        const toWorkload = (groupCurrentSnapshotCacheMaxEntries: number) => ({
            runner: 'passed' as const,
            manifestStartedAtEpochMs: windowStartedAtEpochMs,
            manifestCompletedAtEpochMs: windowStartedAtEpochMs + 4_500_000,
            manifestAgents: 15,
            eventHistoryMaxEvents: 10_000,
            groupCurrentSnapshotCacheMaxEntries,
            apiProcesses: 3,
            churnStarted: 1,
            churnPassed: 1,
            churnFailedRunIds: []
        });
        // One API process reporting every 30 s for 20 minutes; its last reading is `lastKept`.
        const toSamples = (lastKept: number) =>
            Array.from({ length: 41 }, (_value, sample) => ({
                atEpochMs: windowStartedAtEpochMs + sample * 30_000,
                agentId: null,
                serviceId: 'server-1',
                value: {
                    caches: {
                        groupAudienceSnapshots: sample === 40 ? lastKept : sample,
                        groupAudienceMemberships: sample === 40 ? lastKept : sample
                    }
                } satisfies ApiJsonValue
            }));
        const computeRows = (workload: ReturnType<typeof toWorkload>, adminRealtime: ReturnType<typeof toSamples>) =>
            computeGrowthVerdict({
                surveyedSurfaceIds: audience.map((surface) => surface.id),
                surfaces: audience,
                run: { windowStartedAtEpochMs, workload },
                samples: { ...NO_SAMPLES, 'admin-realtime': adminRealtime }
            }).rows;

        it('bounds each cache\'s rows by the one cache cap the run started its API processes with', () => {
            const kept = computeRows(toWorkload(512), toSamples(71));
            const overCap = computeRows(toWorkload(32), toSamples(71));

            expect(kept.map((row) => [row.surfaceId, row.reader, row.outcome, row.bound])).toEqual([
                [20, 'admin-realtime caches.groupAudienceSnapshots server-1', 'pass', '≤ 512'],
                [21, 'admin-realtime caches.groupAudienceSnapshots server-1', 'pass', '≤ 512'],
                [21, 'admin-realtime caches.groupAudienceMemberships server-1', 'pass', '≤ 512'],
                [92, 'admin-realtime caches.groupAudienceMemberships server-1', 'pass', '≤ 512']
            ]);
            expect(overCap.map((row) => [row.outcome, row.bound])).toEqual(Array(4).fill(['fail', '≤ 32']));
        });
    });

    it('bounds the topology idempotency records by the 24-hour finished retention, guarded against rows without expiry', () => {
        const configMutations = GROWTH_SURFACES.find((surface) => surface.readers.some((reader) => reader.path.includes('group-topology:config-mutation')));

        expect(configMutations?.classification).toEqual({ growthClass: 'ttl-beyond-run', ttlMs: 86_400_000 });
        expect(configMutations?.readers[0]?.neverExpiringPath).toEqual([
            'runtimeState',
            'neverExpireByNamespace',
            'group-topology:config-mutation'
        ]);
    });

    describe('black-box runtime event history', () => {
        const surface = GROWTH_SURFACES.find((candidate) => candidate.readers.some((reader) => reader.path.join('.') === 'eventHistory.retainedEvents'))!;
        const windowStartedAtEpochMs = 1_800_000_000_000;
        const toWorkload = (eventHistoryMaxEvents: number) => ({
            runner: 'passed' as const,
            manifestStartedAtEpochMs: windowStartedAtEpochMs,
            manifestCompletedAtEpochMs: windowStartedAtEpochMs + 4_500_000,
            manifestAgents: 15,
            eventHistoryMaxEvents,
            groupCurrentSnapshotCacheMaxEntries: 32,
            apiProcesses: 3,
            churnStarted: 1,
            churnPassed: 1,
            churnFailedRunIds: []
        });
        // Two agents reporting every 30 s for 20 minutes; the second agent's last reading is `lastRetained`.
        const toSamples = (lastRetained: number) =>
            ['controller-01', 'controller-02'].flatMap((agentId, agent) =>
                Array.from({ length: 41 }, (_value, sample) => ({
                    atEpochMs: windowStartedAtEpochMs + sample * 30_000,
                    agentId,
                    serviceId: null,
                    value: {
                        eventHistory: { retainedEvents: agent === 1 && sample === 40 ? lastRetained : sample * 200 }
                    } satisfies ApiJsonValue
                }))
            );
        const computeRow = (workload: ReturnType<typeof toWorkload> | null, browserStats: ReturnType<typeof toSamples>) =>
            computeGrowthVerdict({
                surveyedSurfaceIds: [surface.id],
                surfaces: [surface],
                run: { windowStartedAtEpochMs, workload },
                samples: { ...NO_SAMPLES, 'browser-stats': browserStats }
            }).rows[0]!;

        it('passes while every agent retains at most the events the workload bounds, and fails one above', () => {
            expect(computeRow(toWorkload(10_000), toSamples(10_000)).outcome).toBe('pass');
            expect(computeRow(toWorkload(10_000), toSamples(10_001)).outcome).toBe('fail');
        });

        it('takes the bound from the workload the run recorded', () => {
            const row = computeRow(toWorkload(5_000), toSamples(5_001));

            expect(row.outcome).toBe('fail');
            expect(row.bound).toBe('≤ 5000');
        });

        it('has no data without a reading, and none while the run recorded no workload to take the bound from', () => {
            expect(computeRow(toWorkload(10_000), []).outcome).toBe('no-data');
            expect(computeRow(null, toSamples(100)).outcome).toBe('no-data');
        });
    });
});
