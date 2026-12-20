import {
    describe,
    expect,
    it
} from 'vitest';

import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_CONGESTION_EPISODE_BOUNDS_MS } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import {
    AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS,
    computeALOutboundPublicationFiguresAfterSelection,
    computeALOutboundPublicationFiguresAfterSubmission,
    toIdleALOutboundPublicationFigures
} from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import { computeBoundedHistogramRecorded, type BoundedHistogram } from '@shared/measurement/bounded-histogram.ts';

import type { RallarBlackBoxBrowserRallarRuntime } from '../../../shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import {
    createDefaultRallarBlackBoxBrowserTestRuntime,
    type RallarBlackBoxBrowserTestRuntime,
    type RallarBlackBoxTestRecord,
    type RallarBlackBoxTestResult
} from '../../../shared-test/rallar-bb-test/mod.ts';
import type { RallarBlackBoxTestAlmUsage } from '../../../shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { decodeRecord } from '../../../shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { createBrowserRallarRequiredMethodsTestDouble } from '../browser-rallar-required-methods-test-double.ts';
import { createDeterministicRuntime } from './create-deterministic-runtime.ts';

const PUBLICATION_FIGURES = computeALOutboundPublicationFiguresAfterSubmission(
    computeALOutboundPublicationFiguresAfterSelection(toIdleALOutboundPublicationFigures(), {
        atMs: 1_150,
        stagedAtMs: [1_000],
        missedOpportunities: 1
    }),
    { atMs: 1_150, settledAtMs: 1_190, selected: 1, selectedBytes: 100, drain: { messages: 8, bytes: 65_536 } }
);
const PUBLICATION_REPORT: RallarBlackBoxTestAlmUsage['publication'] = {
    lanes: 1,
    streams: 2,
    staged: 3,
    stagedBytes: 300,
    limits: AL_PUBLICATION_STAGE_LIMITS,
    counters: { staged: 5, superseded: 1, expired: 0, refused: 1, cancelled: 0, admitted: 1, deferred: 2 },
    figures: PUBLICATION_FIGURES
};
const ORDERING_COUNTERS: RallarBlackBoxTestAlmUsage['ordering'] = { entered: 4, omitted: 1, witnessed: 2, beforeEntry: 3 };
const CONGESTION_EPISODES: RallarBlackBoxTestAlmUsage['congestionEpisodes'] = {
    durationMs: {
        upperBounds: AL_CONGESTION_EPISODE_BOUNDS_MS,
        bucketCounts: [0, 0, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        count: 3,
        sum: 250,
        min: 50,
        max: 100
    },
    openEpisodes: 1,
    unrecordedSamples: 0
};
const EDGE_ORDER_USAGE: RallarBlackBoxTestAlmUsage['edgeOrder'] = {
    streams: 2,
    heldMessages: 5,
    evictedStreams: 1,
    lateDrops: 3,
    gaps: 1,
    heldDropped: 2,
    sendStreams: 1,
    openSends: 4
};
const ORDERED_TRACK_RATE: RallarBlackBoxTestAlmUsage['orderedTrackRate'] = {
    sendsPerSecond: 2,
    burst: 2,
    roomTracks: 256,
    roomTracksHeld: 3
};
/** What a page that recorded on other bounds answers: a whole histogram, whose only fault is its bounds. */
function toRecordedOnOtherBounds(upperBounds: readonly number[], samples: readonly number[]): BoundedHistogram {
    return computeBoundedHistogramRecorded(assertBoundedHistogram(upperBounds, 'the other bounds'), samples).histogram;
}

const FIRST_REPORT: RallarBlackBoxTestAlmUsage = {
    usage: { admissions: 3, bytes: 912, oldestAgeMs: 1_250, tracks: 2 },
    own: { admissions: 2, bytes: 600 },
    inbound: { admissions: 1, bytes: 312 },
    limits: AL_VOLATILE_SESSION_LIMITS,
    overloaded: false,
    orderingTracks: 3,
    deliveredMarkers: 3,
    repliesHeld: 2,
    replyWaitsOpen: 1,
    publication: PUBLICATION_REPORT,
    ordering: ORDERING_COUNTERS,
    congestionEpisodes: CONGESTION_EPISODES,
    edgeOrder: EDGE_ORDER_USAGE,
    orderedTrackRate: ORDERED_TRACK_RATE
};
const SECOND_REPORT: RallarBlackBoxTestAlmUsage = {
    usage: { admissions: 1_500, bytes: 60_000, oldestAgeMs: 29_000, tracks: 64 },
    own: { admissions: 500, bytes: 20_000 },
    inbound: { admissions: 1_000, bytes: 40_000 },
    limits: AL_VOLATILE_SESSION_LIMITS,
    overloaded: true,
    orderingTracks: 256,
    deliveredMarkers: 256,
    repliesHeld: 512,
    replyWaitsOpen: 0,
    publication: { ...PUBLICATION_REPORT, lanes: 0, streams: 0, staged: 0, stagedBytes: 0 },
    ordering: { ...ORDERING_COUNTERS, entered: 900 },
    congestionEpisodes: { ...CONGESTION_EPISODES, openEpisodes: 0 },
    edgeOrder: { ...EDGE_ORDER_USAGE, streams: 256, heldMessages: 0, openSends: 0 },
    orderedTrackRate: { ...ORDERED_TRACK_RATE, roomTracksHeld: 256 }
};

function createDefaultPageRuntime(
    readAlmUsage: RallarBlackBoxBrowserRallarRuntime['readAlmUsage']
): RallarBlackBoxBrowserTestRuntime {
    return createPageRuntime(readAlmUsage, async () => ({ connected: true }));
}

function createPageRuntime(
    readAlmUsage: RallarBlackBoxBrowserRallarRuntime['readAlmUsage'],
    health: RallarBlackBoxBrowserRallarRuntime['health']
): RallarBlackBoxBrowserTestRuntime {
    return createDefaultRallarBlackBoxBrowserTestRuntime({
        rallarRuntime: {
            ...createBrowserRallarRequiredMethodsTestDouble(),
            connect: async () => ({ connected: true }),
            send: async () => ({ sent: true }),
            readAlmUsage,
            refreshRoom: async () => undefined,
            close: async () => ({ closed: true }),
            health
        }
    });
}

/** A connected page whose counters answer the next reading, holding the last. */
function createCongestionPageRuntime(
    readings: readonly (ALCongestionCounters | RallarBlackBoxTestRecord | undefined)[]
): RallarBlackBoxBrowserTestRuntime {
    let index = 0;
    return createDefaultRallarBlackBoxBrowserTestRuntime({
        rallarRuntime: {
            ...createBrowserRallarRequiredMethodsTestDouble(),
            connect: async () => ({ connected: true }),
            send: async () => ({ sent: true }),
            readAlmUsage: async () => FIRST_REPORT,
            readCongestionCounters: async () => readings[Math.min(index++, readings.length - 1)],
            refreshRoom: async () => undefined,
            close: async () => ({ closed: true }),
            health: async () => ({ connected: true })
        }
    });
}

async function readStats(runtime: RallarBlackBoxBrowserTestRuntime, commandId: string): Promise<RallarBlackBoxTestResult> {
    const result = await runtime.run({ kind: 'stats', commandId });
    expect(result.ok).toBe(true);
    return result;
}

describe('the stats result rallar.alm block', () => {
    it.each(
        [
            { settlement: 'resolve', reassigned: true },
            { settlement: 'reject', reassigned: true },
            { settlement: 'resolve', reassigned: false },
            { settlement: 'reject', reassigned: false }
        ] as const
    )('settling held page Health $settlement retains caller observation; reassigned=$reassigned', async ({ settlement, reassigned }) => {
        const entered = Promise.withResolvers<void>();
        const held = Promise.withResolvers<{ readonly page: string; }>();
        const ledgerReads: string[] = [];
        const runtime = createPageRuntime(async () => {
            ledgerReads.push('page-ledger-read');
            return reassigned ? SECOND_REPORT : FIRST_REPORT;
        }, async () => {
            entered.resolve();
            return await held.promise;
        });
        const original = { runId: 'health-A', agentId: 'agent-A' };
        const current = reassigned ? { runId: 'health-B', agentId: 'agent-B' } : original;
        expect((await runtime.run({ kind: 'configure', commandId: 'A-config', config: original }, original)).ok).toBe(true);
        const originalFailure = new Error('original page Health failed');
        const pending = runtime.run({ kind: 'health', commandId: 'A-health' }, original);
        await entered.promise;
        try {
            if (reassigned) {
                expect(
                    (await runtime.run({ kind: 'configure', commandId: 'B-config', config: { ...current, defaults: { connection: 'B' } } }, current)).ok
                )
                    .toBe(true);
                expect(
                    (await runtime.run({
                        kind: 'recipe.load',
                        commandId: 'B-load',
                        recipe: { schemaVersion: 1, recipeId: 'B-body', commands: [{ kind: 'health', commandId: 'B-child' }] }
                    }, current)).ok
                ).toBe(true);
                expect((await runtime.run({ kind: 'stats', commandId: 'B-stats' }, current)).ok).toBe(true);
                runtime.recordEvent({ kind: 'event', topic: 'B-health-independent-observation' });
            }
            const before = runtime.state();
            const beforeLedgerReads = [...ledgerReads];
            if (settlement === 'resolve') {
                held.resolve({ page: 'A' });
            }
            else {
                held.reject(originalFailure);
            }
            const result = await pending;
            expect(result.ok).toBe(settlement === 'resolve');
            if (settlement === 'resolve') {
                expect(result.value).toMatchObject({ rallar: { page: 'A' }, stats: { ...original, lastCommandId: 'A-config', counters: { commands: 1 } } });
                const stats = decodeRecord(decodeRecord(result.value).stats);
                if (reassigned) {
                    expect(stats.rallar).not.toHaveProperty('alm');
                }
                else {
                    expect(stats.rallar).toMatchObject({ alm: FIRST_REPORT });
                    expect(runtime.state().latestStats?.rallar?.alm).toEqual(FIRST_REPORT);
                    expect(runtime.state().events.find((event) => event.topic === 'rallar.bb.stats')?.control).toEqual({
                        ...original,
                        rootCommandId: 'A-health'
                    });
                }
            }
            else {
                expect(result.error?.message).toBe(originalFailure.message);
            }
            if (reassigned) {
                expect(runtime.state()).toEqual(before);
                expect(ledgerReads).toEqual(beforeLedgerReads);
                const replay = await runtime.run({ kind: 'stats', commandId: 'B-stats' }, current);
                expect(replay.replayed).toBe(true);
                expect(replay.value).toEqual(before.resultCache['B-stats'].value);
            }
            else {
                expect(runtime.state().resultCache['A-health']).toEqual(result);
                expect(ledgerReads).toEqual(settlement === 'resolve' ? ['page-ledger-read'] : []);
            }
        }
        finally {
            held.resolve({ page: 'A' });
            await pending;
        }
    });

    it.each(
        ([
            { kind: 'stats', settlement: 'resolve', reassigned: true },
            { kind: 'stats', settlement: 'reject', reassigned: true },
            { kind: 'health', settlement: 'resolve', reassigned: true },
            { kind: 'health', settlement: 'reject', reassigned: true },
            { kind: 'stats', settlement: 'resolve', reassigned: false },
            { kind: 'stats', settlement: 'reject', reassigned: false },
            { kind: 'health', settlement: 'resolve', reassigned: false },
            { kind: 'health', settlement: 'reject', reassigned: false }
        ] as const).flatMap((cell) => (['ledger', 'congestion'] as const).map((source) => ({ ...cell, source })))
    )('settling held $kind $source $settlement retains assignment ownership; reassigned=$reassigned', async ({ kind, settlement, reassigned, source }) => {
        const entered = Promise.withResolvers<void>();
        const held = Promise.withResolvers<RallarBlackBoxTestAlmUsage | ALCongestionCounters>();
        const firstCongestion = { dropped: 0, deferred: 3, handedOver: 0, rateLimited: 0, circuitOpen: 0, queuedBytesHighWater: 0 };
        const secondCongestion = { dropped: 1, deferred: 3, handedOver: 1, rateLimited: 2, circuitOpen: 1, queuedBytesHighWater: 4_096 };
        let reading = 0;
        const readHeldPageValue = async () => {
            if (reading++ === 0) {
                entered.resolve();
                return await held.promise;
            }
            return source === 'ledger' ? SECOND_REPORT : secondCongestion;
        };
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            rallarRuntime: {
                ...createBrowserRallarRequiredMethodsTestDouble(),
                connect: async () => ({ connected: true }),
                send: async () => ({ sent: true }),
                refreshRoom: async () => undefined,
                close: async () => ({ closed: true }),
                readAlmUsage: source === 'ledger' ? readHeldPageValue : async () => reading === 0 ? FIRST_REPORT : SECOND_REPORT,
                readCongestionCounters: source === 'congestion' ? readHeldPageValue : async () => firstCongestion,
                health: async () => ({ connected: true })
            }
        });
        const original = { runId: 'ledger-A', agentId: 'agent-A' };
        const current = reassigned ? { runId: 'ledger-B', agentId: 'agent-B' } : original;
        const originalFailure = new Error(`original page ${source} read failed`);
        expect((await runtime.run({ kind: 'configure', commandId: 'A-config', config: original }, original)).ok)
            .toBe(true);
        const pending = runtime.run({ kind, commandId: 'A-read' }, original);
        await entered.promise;
        try {
            if (reassigned) {
                expect(
                    (await runtime.run({ kind: 'configure', commandId: 'B-config', config: { ...current, defaults: { connection: 'B' } } }, current)).ok
                )
                    .toBe(true);
                expect(
                    (await runtime.run({
                        kind: 'recipe.load',
                        commandId: 'B-load',
                        recipe: { schemaVersion: 1, recipeId: 'B-body', commands: [{ kind: 'health', commandId: 'B-child' }] }
                    }, current)).ok
                ).toBe(true);
                expect((await runtime.run({ kind: 'stats', commandId: 'B-stats' }, current)).ok).toBe(true);
                runtime.recordEvent({ kind: 'event', topic: 'B-independent-observation' });
            }
            const before = runtime.state();
            if (settlement === 'resolve') {
                held.resolve(source === 'ledger' ? FIRST_REPORT : firstCongestion);
            }
            else {
                held.reject(originalFailure);
            }
            const result = await pending;
            expect(result.ok).toBe(settlement === 'resolve');
            if (settlement === 'resolve') {
                const stats = kind === 'health' ? decodeRecord(result.value).stats : result.value;
                expect(stats).toMatchObject({ ...original, rallar: { alm: FIRST_REPORT, congestion: firstCongestion } });
            }
            if (settlement === 'reject') {
                expect(result.error?.message).toBe(originalFailure.message);
            }
            if (reassigned) {
                expect.soft(runtime.state().latestStats).toEqual(before.latestStats);
                expect.soft(runtime.state().events).toEqual(before.events);
                expect.soft(runtime.state().commandHistory).toEqual(before.commandHistory);
                expect.soft(runtime.state().resultCache).toEqual(before.resultCache);
                expect.soft(runtime.state().currentConfig).toEqual(before.currentConfig);
                expect.soft(runtime.state().loadedRecipe).toEqual(before.loadedRecipe);
                expect.soft(runtime.state().status).toBe(before.status);
                const replay = await runtime.run({ kind: 'stats', commandId: 'B-stats' }, current);
                expect(replay.replayed).toBe(true);
                expect(replay.value).toEqual(before.resultCache['B-stats'].value);
                const fresh = await runtime.run({ kind: 'stats', commandId: 'B-fresh-stats' }, current);
                expect(fresh.ok).toBe(true);
                expect(fresh.value).toMatchObject({
                    ...current,
                    rallar: { alm: SECOND_REPORT, congestion: source === 'congestion' ? secondCongestion : firstCongestion }
                });
            }
            else if (settlement === 'resolve') {
                expect(runtime.state().latestStats?.rallar?.alm).toEqual(FIRST_REPORT);
                expect(runtime.state().events.find((event) => event.topic === 'rallar.bb.stats')?.control).toEqual({ ...original, rootCommandId: 'A-read' });
                expect(runtime.state().resultCache['A-read']).toEqual(result);
            }
        }
        finally {
            held.resolve(source === 'ledger' ? FIRST_REPORT : firstCongestion);
            await pending;
        }
    });

    it('reads the page session ledger afresh at every stats command, into its result, its event and the latest stats', async () => {
        let reading = 0;
        const runtime = createDefaultPageRuntime(async () => reading++ === 0 ? FIRST_REPORT : SECOND_REPORT);

        const first = await readStats(runtime, 'stats-1');
        const second = await readStats(runtime, 'stats-2');

        expect(first.value).toMatchObject({ rallar: { alm: FIRST_REPORT } });
        expect(second.value).toMatchObject({ rallar: { alm: SECOND_REPORT } });
        expect(runtime.state().latestStats?.rallar?.alm).toEqual(SECOND_REPORT);
        const statsEvents = runtime.state().events.filter((event) => event.topic === 'rallar.bb.stats');
        expect(statsEvents.map((event) => decodeRecord(decodeRecord(event.payload).rallar).alm)).toEqual([
            FIRST_REPORT,
            SECOND_REPORT
        ]);
    });

    it('carries the ledger in the stats of a health result too', async () => {
        const runtime = createDefaultPageRuntime(async () => FIRST_REPORT);

        const result = await runtime.run({ kind: 'health', commandId: 'health-1' });

        expect(result.ok).toBe(true);
        expect(result.value).toMatchObject({ stats: { rallar: { alm: FIRST_REPORT } } });
    });

    it('leaves the block absent while the page has not connected', async () => {
        const stats = await readStats(createDefaultPageRuntime(async () => undefined), 'stats-1');

        expect(stats.value).toHaveProperty('rallar');
        expect(decodeRecord(stats.value).rallar).not.toHaveProperty('alm');
    });

    it('drops the block once the page disconnects mid-run, carrying no earlier reading forward', async () => {
        let reading = 0;
        const runtime = createDefaultPageRuntime(async () => reading++ === 0 ? FIRST_REPORT : undefined);

        const connected = await readStats(runtime, 'stats-1');
        const disconnected = await readStats(runtime, 'stats-2');

        expect(connected.value).toMatchObject({ rallar: { alm: FIRST_REPORT } });
        expect(decodeRecord(disconnected.value).rallar).not.toHaveProperty('alm');
        expect(runtime.state().latestStats?.rallar).not.toHaveProperty('alm');
    });

    it('leaves the block absent on a runtime that drives no Rallar page', async () => {
        const browserStats = await readStats(createDefaultRallarBlackBoxBrowserTestRuntime(), 'stats-1');
        const result = await createDeterministicRuntime().run({ kind: 'stats', commandId: 'stats-2' });

        expect(decodeRecord(browserStats.value).rallar).not.toHaveProperty('alm');
        expect(decodeRecord(result.value).rallar).not.toHaveProperty('alm');
    });

    it('fails the stats command when the page answers with something that is not a ledger report, naming each bad field', async () => {
        const runtime = createDefaultPageRuntime(async () => ({
            usage: { admissions: -1, bytes: 0, oldestAgeMs: 0 },
            own: { admissions: 0, bytes: -2 },
            limits: AL_VOLATILE_SESSION_LIMITS,
            overloaded: 'no',
            orderingTracks: 2.5,
            deliveredMarkers: -1,
            repliesHeld: 1.5,
            publication: {
                ...PUBLICATION_REPORT,
                stagedBytes: -1,
                limits: { maxStreams: 64, maxStagedValues: 1_000 },
                counters: { ...PUBLICATION_REPORT.counters, cancelled: 0.5 },
                figures: { ...PUBLICATION_FIGURES, unrecordedSamples: 0.5 }
            },
            ordering: { ...ORDERING_COUNTERS, witnessed: -1, beforeEntry: 1.5 },
            congestionEpisodes: CONGESTION_EPISODES,
            edgeOrder: { ...EDGE_ORDER_USAGE, heldMessages: -1, openSends: 0.5 },
            orderedTrackRate: { ...ORDERED_TRACK_RATE, roomTracksHeld: -1 }
        }));

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s session ledger report is not valid: usage.admissions is not a count; ' +
                'usage.tracks is not a count; own.bytes is not a count; inbound.admissions is not a count; ' +
                'inbound.bytes is not a count; overloaded is not a boolean; orderingTracks is not a count; ' +
                'deliveredMarkers is not a count; repliesHeld is not a count; replyWaitsOpen is not a count; ' +
                'publication.stagedBytes is not a count; publication.limits.maxStagedBytes is not a count; ' +
                'publication.counters.cancelled is not a count; publication.figures.unrecordedSamples is not a count; ' +
                'ordering.witnessed is not a count; ordering.beforeEntry is not a count; ' +
                'edgeOrder.heldMessages is not a count; edgeOrder.openSends is not a count; ' +
                'orderedTrackRate.roomTracksHeld is not a count'
        );
    });

    it('carries the page\'s edge-order block into the stats result and the latest stats', async () => {
        const runtime = createDefaultPageRuntime(async () => FIRST_REPORT);

        const stats = await readStats(runtime, 'stats-1');

        expect(stats.value).toMatchObject({ rallar: { alm: { edgeOrder: EDGE_ORDER_USAGE } } });
        expect(runtime.state().latestStats?.rallar?.alm?.edgeOrder).toEqual(EDGE_ORDER_USAGE);
    });

    it('fails the stats command when the page answers a ledger report without its edge-order block', async () => {
        const { edgeOrder: _edgeOrder, ...withoutEdgeOrder } = FIRST_REPORT;
        const runtime = createDefaultPageRuntime(async () => withoutEdgeOrder);

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s session ledger report is not valid: edgeOrder.streams is not a count; ' +
                'edgeOrder.heldMessages is not a count; edgeOrder.evictedStreams is not a count; ' +
                'edgeOrder.lateDrops is not a count; edgeOrder.gaps is not a count; edgeOrder.heldDropped is not a count; ' +
                'edgeOrder.sendStreams is not a count; edgeOrder.openSends is not a count'
        );
    });

    it('carries the page\'s ordered track block into the stats result and the latest stats', async () => {
        const runtime = createDefaultPageRuntime(async () => FIRST_REPORT);

        const stats = await readStats(runtime, 'stats-1');

        expect(stats.value).toMatchObject({ rallar: { alm: { orderedTrackRate: ORDERED_TRACK_RATE } } });
        expect(runtime.state().latestStats?.rallar?.alm?.orderedTrackRate).toEqual(ORDERED_TRACK_RATE);
    });

    it('fails the stats command when the page answers a ledger report without its ordered track block', async () => {
        const { orderedTrackRate: _orderedTrackRate, ...withoutOrderedTrackRate } = FIRST_REPORT;
        const runtime = createDefaultPageRuntime(async () => withoutOrderedTrackRate);

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s session ledger report is not valid: orderedTrackRate.sendsPerSecond is not a count; ' +
                'orderedTrackRate.burst is not a count; orderedTrackRate.roomTracks is not a count; ' +
                'orderedTrackRate.roomTracksHeld is not a count'
        );
    });

    it('fails the stats command when the page answers a ledger report without its ordering counters', async () => {
        const { ordering: _ordering, ...withoutOrdering } = FIRST_REPORT;
        const runtime = createDefaultPageRuntime(async () => withoutOrdering);

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s session ledger report is not valid: ordering.entered is not a count; ' +
                'ordering.omitted is not a count; ordering.witnessed is not a count; ordering.beforeEntry is not a count'
        );
    });

    it('fails the stats command when the page answers a ledger report without its publication stage report', async () => {
        const { publication: _publication, ...withoutPublication } = FIRST_REPORT;
        const runtime = createDefaultPageRuntime(async () => withoutPublication);

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s session ledger report is not valid: publication.lanes is not a count; ' +
                'publication.streams is not a count; publication.staged is not a count; ' +
                'publication.stagedBytes is not a count; publication.limits.maxStreams is not a count; ' +
                'publication.limits.maxStagedValues is not a count; publication.limits.maxStagedBytes is not a count; ' +
                'publication.counters.staged is not a count; publication.counters.superseded is not a count; ' +
                'publication.counters.expired is not a count; publication.counters.refused is not a count; ' +
                'publication.counters.cancelled is not a count; publication.counters.admitted is not a count; ' +
                'publication.counters.deferred is not a count; publication.figures.selectionAgeMs must be an object; ' +
                'publication.figures.selectionToAdmissionMs must be an object; ' +
                'publication.figures.drainMessagesPercent must be an object; ' +
                'publication.figures.drainBytesPercent must be an object; ' +
                'publication.figures.submittedOpportunities is not a count; ' +
                'publication.figures.missedOpportunities is not a count; publication.figures.unrecordedSamples is not a count'
        );
    });

    it('decodes the publication figures into the stats result', async () => {
        const runtime = createDefaultPageRuntime(async () => FIRST_REPORT);

        const stats = await readStats(runtime, 'stats-1');

        expect(stats.value).toMatchObject({ rallar: { alm: { publication: { figures: PUBLICATION_FIGURES } } } });
        expect(runtime.state().latestStats?.rallar?.alm?.publication.figures).toEqual(PUBLICATION_FIGURES);
    });

    it('fails the stats command when the page answers figures on other bounds, or a malformed histogram, naming each bad field', async () => {
        const otherAgeBounds = AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS.map((bound) => bound * 2);
        const runtime = createDefaultPageRuntime(async () => ({
            ...FIRST_REPORT,
            publication: {
                ...PUBLICATION_REPORT,
                figures: {
                    ...PUBLICATION_FIGURES,
                    // The one selection of the figures above, 1,150 - 1,000 = 150 ms after its value was staged.
                    selectionAgeMs: toRecordedOnOtherBounds(otherAgeBounds, [150]),
                    drainBytesPercent: { ...PUBLICATION_FIGURES.drainBytesPercent, bucketCounts: [1.5, 0, 0, 0, 0, 0, 0] },
                    missedOpportunities: -1
                }
            }
        }));

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s session ledger report is not valid: ' +
                'publication.figures.selectionAgeMs.upperBounds are not the bounds declared for it; ' +
                'publication.figures.drainBytesPercent.bucketCounts[0] must be a whole number of at least 0; ' +
                'publication.figures.missedOpportunities is not a count'
        );
    });
});

describe('the stats result rallar.alm.congestionEpisodes block', () => {
    it('carries the connect\'s congestion episodes: their durations, the ones still open and the ones it let go', async () => {
        const runtime = createDefaultPageRuntime(async () => FIRST_REPORT);

        const stats = await readStats(runtime, 'stats-1');

        expect(stats.value).toMatchObject({ rallar: { alm: { congestionEpisodes: CONGESTION_EPISODES } } });
    });

    // Two pages' durations compare bucket by bucket only on one set of bounds, so another set is a refusal.
    it('fails the stats command when the page answers episodes on other bounds, a bad count or none, naming each', async () => {
        const otherBounds = AL_CONGESTION_EPISODE_BOUNDS_MS.map((bound) => bound * 2);
        const onOtherBounds = createDefaultPageRuntime(async () => ({
            ...FIRST_REPORT,
            congestionEpisodes: {
                // The three durations of the episodes above: 50 + 100 + 100 = 250 ms.
                durationMs: toRecordedOnOtherBounds(otherBounds, [50, 100, 100]),
                openEpisodes: -1,
                unrecordedSamples: 0.5
            }
        }));
        const { congestionEpisodes: _omitted, ...withoutEpisodes } = FIRST_REPORT;
        const absent = createDefaultPageRuntime(async () => withoutEpisodes);

        const refused = await onOtherBounds.run({ kind: 'stats', commandId: 'stats-1' });
        const refusedAbsent = await absent.run({ kind: 'stats', commandId: 'stats-2' });

        expect(refused.error?.message).toBe(
            'The page\'s session ledger report is not valid: ' +
                'congestionEpisodes.durationMs.upperBounds are not the bounds declared for it; ' +
                'congestionEpisodes.openEpisodes is not a count; congestionEpisodes.unrecordedSamples is not a count'
        );
        expect(refusedAbsent.ok).toBe(false);
        expect(refusedAbsent.error?.message).toContain('congestionEpisodes.durationMs');
    });
});

describe('the stats result rallar.congestion block', () => {
    const DEFERRED: ALCongestionCounters = {
        dropped: 0,
        deferred: 3,
        handedOver: 0,
        rateLimited: 0,
        circuitOpen: 0,
        queuedBytesHighWater: 0
    };
    const HANDED_OVER: ALCongestionCounters = {
        dropped: 1,
        deferred: 3,
        handedOver: 1,
        rateLimited: 20,
        circuitOpen: 3,
        queuedBytesHighWater: 65_536
    };

    it('reads the page congestion counters afresh at every stats command, beside the ledger', async () => {
        const runtime = createCongestionPageRuntime([DEFERRED, HANDED_OVER]);

        const first = await readStats(runtime, 'stats-1');
        const second = await readStats(runtime, 'stats-2');

        expect(decodeRecord(first.value).rallar).toMatchObject({ alm: FIRST_REPORT, congestion: DEFERRED });
        expect(decodeRecord(decodeRecord(second.value).rallar).congestion).toEqual(HANDED_OVER);
        expect(runtime.state().latestStats?.rallar?.congestion).toEqual(HANDED_OVER);
        const statsEvents = runtime.state().events.filter((event) => event.topic === 'rallar.bb.stats');
        expect(statsEvents.map((event) => decodeRecord(decodeRecord(event.payload).rallar).congestion)).toEqual([
            DEFERRED,
            HANDED_OVER
        ]);
    });

    it('leaves the block absent while the page has not connected, and on a runtime that drives no Rallar page', async () => {
        const unconnected = await readStats(createCongestionPageRuntime([undefined]), 'stats-1');
        const pageless = await readStats(createDefaultRallarBlackBoxBrowserTestRuntime(), 'stats-2');

        expect(decodeRecord(unconnected.value).rallar).not.toHaveProperty('congestion');
        expect(decodeRecord(pageless.value).rallar).not.toHaveProperty('congestion');
    });

    it('fails the stats command when the page answers counters that are not counts, naming each bad field', async () => {
        const runtime = createCongestionPageRuntime([{ ...DEFERRED, dropped: -1, deferred: 2.5, queuedBytesHighWater: -4 }]);

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s congestion counters are not valid: dropped is not a count; deferred is not a count; ' +
                'queuedBytesHighWater is not a count'
        );
    });

    it('fails the stats command when the page answers counters without the refused hand-offs and the queued bytes', async () => {
        const runtime = createCongestionPageRuntime([{ dropped: 0, deferred: 3, handedOver: 0 }]);

        const result = await runtime.run({ kind: 'stats', commandId: 'stats-1' });

        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe(
            'The page\'s congestion counters are not valid: rateLimited is not a count; circuitOpen is not a count; ' +
                'queuedBytesHighWater is not a count'
        );
    });
});

it('browser Health carries one nested history snapshot before its own stats and result events', async () => {
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ eventHistory: { mode: 'recent', maxEvents: 64 } });
    expect((await runtime.run({ kind: 'reset', commandId: 'reset-before-capture' })).ok).toBe(true);
    runtime.recordEvent({ kind: 'event', topic: 'bootstrap-before-assignment' });
    runtime.beginEventCapture({ runId: 'run', agentId: 'agent' });
    const result = await runtime.run({ kind: 'health', commandId: 'actual-health' }, { runId: 'run', agentId: 'agent' });
    expect(result.ok).toBe(true);
    expect(result.value).not.toHaveProperty('eventHistory');
    expect(result.value).toMatchObject({
        stats: {
            eventHistory: {
                policy: { mode: 'recent', maxEvents: 64 },
                generation: 1,
                totalEvents: 2,
                retainedEvents: 2,
                evictedEvents: 0,
                countsByKind: { event: 1, result: 1, stats: 0, diagnostic: 0, message: 0, report: 0, state: 0 },
                capture: { status: 'continuous', identity: { runId: 'run', agentId: 'agent' }, start: { generation: 1, ordinal: 3 } }
            }
        }
    });
    expect(runtime.state().eventHistory).toMatchObject({ generation: 1, totalEvents: 4, countsByKind: { event: 1, result: 2, stats: 1 } });
});
