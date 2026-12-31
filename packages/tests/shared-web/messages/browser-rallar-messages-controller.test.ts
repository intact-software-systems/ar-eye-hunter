import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BrowserInboundOrderingCountersSink } from '@shared-web/browser/connection/browser-inbound-ordering-counters-sink.ts';
import { BrowserOutboundCongestionEpisodesSink } from '@shared-web/browser/connection/browser-outbound-congestion-episodes-sink.ts';
import { BrowserOutboundLinkEstimatesSink } from '@shared-web/browser/connection/link-estimate/browser-outbound-link-estimates-sink.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { ALOrderedTrackRate, type ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { toIdleALOutboundPublicationFigures } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import {
    ALVolatileSessionBudget,
    type ALVolatileSessionLimits
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime
} from './rallar-facade-test-runtime.ts';

const LIMITS: ALVolatileSessionLimits = { maxAdmissions: 2, maxBytes: 1_024, maxAgeMs: 300_000, maxTracks: 4 };
const STAGE_LIMITS: ALPublicationStageLimits = { maxStreams: 4, maxStagedValues: 8, maxStagedBytes: 65_536 };
const TRACK_RATE_LIMITS: ALOrderedTrackRateLimits = { sendsPerSecond: 1, burst: 3 };
const NO_PUBLICATION_COUNTERS = { staged: 0, superseded: 0, expired: 0, refused: 0, cancelled: 0, admitted: 0, deferred: 0 };
const NO_ORDERING_COUNTERS = { entered: 0, omitted: 0, witnessed: 0, beforeEntry: 0 };
const NO_CONGESTION_EPISODES = {
    durationMs: expect.objectContaining({ count: 0 }),
    openEpisodes: 0,
    unrecordedSamples: 0
};
const NO_EDGE_ORDER_USAGE = {
    streams: 0,
    heldMessages: 0,
    evictedStreams: 0,
    lateDrops: 0,
    gaps: 0,
    heldDropped: 0,
    sendStreams: 0,
    openSends: 0
};
const NOT_CONNECTED = 'Rallar is not connected. Call rallar.connect() first.';

const mocks = getRallarFacadeMocks();

installFakeBroadcastChannelPerTest();

// The facade reads the ledger at the server's time, which agrees with the wall clock unless a test says so, so each admission is placed relative to it.
describe('rallar.messages.readUsage', () => {
    let budget: ALVolatileSessionBudget;
    let orderingCounters: BrowserInboundOrderingCountersSink;
    let congestionEpisodes: BrowserOutboundCongestionEpisodesSink;
    let qboxEngine: InboxOutboxEngine;

    beforeEach(() => {
        resetRallarFacadeTestRuntime();
        budget = new ALVolatileSessionBudget(LIMITS);
        orderingCounters = new BrowserInboundOrderingCountersSink(() => {});
        congestionEpisodes = new BrowserOutboundCongestionEpisodesSink({
            diagnostics: () => {},
            settlements: { ws: () => {}, rtc: () => {} }
        });
        qboxEngine = new InboxOutboxEngine({ nowEpochMs: Date.now, random: () => 0.5, reportTaskFailure: () => undefined });
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            middleware: {
                volatileBudget: budget,
                orderingCounters,
                congestionEpisodes,
                publicationStageLimits: STAGE_LIMITS,
                orderedTrackRate: new ALOrderedTrackRate(TRACK_RATE_LIMITS),
                // Never started: a staged value waits for an engine pass the test runs itself.
                qboxEngine
            }
        });
    });

    it('throws the not-connected error before the session connects, and again after it disconnects', async () => {
        const facade = createRallarTestFacade();

        expect(() => facade.messages.readUsage()).toThrow(NOT_CONNECTED);

        await facade.connect();
        await facade.disconnect();

        expect(() => facade.messages.readUsage()).toThrow(NOT_CONNECTED);
    });

    it('keeps a live admission in the ledger when the device clock runs ahead of the server clock', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const serverNowMs = Date.now() - 60_000;
        mocks.readServerEpochMs = () => serverNowMs;
        budget.tryAdmit({ msgId: 'live', bytes: 100, deadlineAtMs: serverNowMs + 5_000, nowMs: serverNowMs, trackKey: undefined });

        expect(facade.messages.readUsage().usage).toMatchObject({ admissions: 1, bytes: 100 });
    });

    it('reads the connected session ledger: what it holds, its four bounds, and not overloaded below them', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const nowMs = Date.now();
        budget.tryAdmit({ msgId: 'ordered-1', bytes: 100, deadlineAtMs: nowMs + 30_000, nowMs: nowMs - 1_000, trackKey: 'track-a' });

        const report = facade.messages.readUsage();

        expect(report).toEqual({
            usage: { admissions: 1, bytes: 100, oldestAgeMs: expect.any(Number), tracks: 1 },
            own: { admissions: 1, bytes: 100 },
            inbound: { admissions: 0, bytes: 0 },
            limits: LIMITS,
            overloaded: false,
            repliesHeld: 0,
            replyWaitsOpen: 0,
            publication: expect.any(Object),
            ordering: NO_ORDERING_COUNTERS,
            congestionEpisodes: NO_CONGESTION_EPISODES,
            edgeOrder: NO_EDGE_ORDER_USAGE,
            orderedTrackRate: TRACK_RATE_LIMITS
        });
        expect(report.usage.oldestAgeMs).toBeGreaterThanOrEqual(1_000);
        expect(report.usage.oldestAgeMs).toBeLessThan(31_000);
    });

    it('reads overloaded once the session holds its admission bound', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const nowMs = Date.now();
        budget.tryAdmit({ msgId: 'unordered-1', bytes: 10, deadlineAtMs: nowMs + 30_000, nowMs, trackKey: undefined });
        budget.tryAdmit({ msgId: 'unordered-2', bytes: 10, deadlineAtMs: nowMs + 30_000, nowMs, trackKey: undefined });

        expect(facade.messages.readUsage()).toMatchObject({ usage: { admissions: 2, bytes: 20, tracks: 0 }, overloaded: true });
    });

    it('reads the session\'s own sends and its arrivals as two pools, not overloaded while arrivals alone hold the bound (D189)', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const nowMs = Date.now();
        budget.record({ msgId: 'received-1', bytes: 40, deadlineAtMs: nowMs + 30_000, nowMs, trackKey: undefined });
        budget.record({ msgId: 'received-2', bytes: 60, deadlineAtMs: nowMs + 30_000, nowMs, trackKey: undefined });

        expect(facade.messages.readUsage()).toMatchObject({
            usage: { admissions: 2, bytes: 100 },
            own: { admissions: 0, bytes: 0 },
            inbound: { admissions: 2, bytes: 100 },
            overloaded: false
        });
        budget.tryAdmit({ msgId: 'sent-1', bytes: 10, deadlineAtMs: nowMs + 30_000, nowMs, trackKey: undefined });
        expect(facade.messages.readUsage()).toMatchObject({
            usage: { admissions: 3, bytes: 110 },
            own: { admissions: 1, bytes: 10 },
            overloaded: true
        });
    });

    it('reads an admission whose deadline has passed as released', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const nowMs = Date.now();
        budget.tryAdmit({ msgId: 'ordered-2', bytes: 10, deadlineAtMs: nowMs - 5_000, nowMs: nowMs - 10_000, trackKey: 'track-b' });

        expect(facade.messages.readUsage()).toEqual({
            usage: { admissions: 0, bytes: 0, oldestAgeMs: 0, tracks: 0 },
            own: { admissions: 0, bytes: 0 },
            inbound: { admissions: 0, bytes: 0 },
            limits: LIMITS,
            overloaded: false,
            repliesHeld: 0,
            replyWaitsOpen: 0,
            publication: expect.any(Object),
            ordering: NO_ORDERING_COUNTERS,
            congestionEpisodes: NO_CONGESTION_EPISODES,
            edgeOrder: NO_EDGE_ORDER_USAGE,
            orderedTrackRate: TRACK_RATE_LIMITS
        });
    });

    it('reads the replies this page holds and its reply waits in flight beside the ledger', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const handle = await facade.messages.ws.send({ scope: 'world', topicId: 'app.ask', typeId: 'app.ask.v1', payload: {} });
        const stop = new AbortController();
        const pending = handle.awaitReply({ timeoutMs: 60_000, signal: stop.signal });

        expect(facade.messages.readUsage()).toMatchObject({ repliesHeld: 0, replyWaitsOpen: 1 });

        stop.abort();
        expect((await pending).status).toBe('aborted');
        expect(facade.messages.readUsage()).toMatchObject({ repliesHeld: 0, replyWaitsOpen: 0 });
    });

    it('reads the publication stage beside the ledger: nothing with the connect\'s limits before a live send, then what it holds staged', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();

        expect(facade.messages.readUsage().publication).toEqual({
            lanes: 0,
            streams: 0,
            staged: 0,
            stagedBytes: 0,
            limits: STAGE_LIMITS,
            counters: NO_PUBLICATION_COUNTERS,
            figures: toIdleALOutboundPublicationFigures()
        });

        const channel = facade.messages.channel<{ readonly x: number; }>({
            topicId: 'app.pose',
            typeId: 'app.pose.v1',
            purpose: 'live',
            access: 'members',
            publication: { cadenceMs: 60_000, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } }
        });
        // The send that finds its lane idle is admitted at once (D469); the next waits staged for the lane's boundary.
        await channel.sendWs({ x: 0 }, { scope: 'world', resourceId: 'entity-0', ttlMs: 60_000 });
        await vi.waitFor(() => expect(facade.messages.readUsage().publication.counters.admitted).toBe(1));
        await channel.sendWs({ x: 1 }, { scope: 'world', resourceId: 'entity-1', ttlMs: 60_000 });

        const staged = facade.messages.readUsage().publication;
        expect(staged).toMatchObject({
            lanes: 1,
            streams: 1,
            staged: 1,
            limits: STAGE_LIMITS,
            counters: { ...NO_PUBLICATION_COUNTERS, staged: 2, admitted: 1 }
        });
        expect(staged.stagedBytes).toBeGreaterThan(0);
    });

    it('reads the connect\'s publication figures in its usage', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        expect(facade.messages.readUsage().publication.figures).toEqual(toIdleALOutboundPublicationFigures());
        const channel = facade.messages.channel<{ readonly x: number; }>({
            topicId: 'app.pose',
            typeId: 'app.pose.v1',
            purpose: 'live',
            access: 'members',
            publication: { cadenceMs: 60_000, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } }
        });
        await channel.sendWs({ x: 1 }, { scope: 'world', resourceId: 'entity-1', ttlMs: 60_000 });

        await qboxEngine.runOnce();
        await qboxEngine.stop();

        const { counters, figures } = facade.messages.readUsage().publication;
        expect(counters.admitted).toBe(1);
        expect(figures).toMatchObject({
            selectionAgeMs: { count: 1 },
            selectionToAdmissionMs: { count: 1 },
            drainMessagesPercent: { count: 1 },
            drainBytesPercent: { count: 1 },
            submittedOpportunities: 1,
            missedOpportunities: 0,
            unrecordedSamples: 0
        });
    });

    it('reads the ordering positions the connect\'s carriers stated, by status, counting each event', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        for (const status of ['entered', 'omitted', 'before-entry', 'before-entry'] as const) {
            orderingCounters.sink({
                kind: 'ordering-position',
                workerId: 'worker-1',
                trackKey: 'track-a',
                seq: 3,
                priorSeq: 2,
                status,
                carrier: 'ws',
                traceId: 'trace-1',
                corrId: 'corr-1'
            });
        }

        expect(facade.messages.readUsage().ordering).toEqual({ entered: 1, omitted: 1, witnessed: 0, beforeEntry: 2 });
    });

    it('reads the congestion episodes the connect measured, and the ones still open', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();
        const trace = { traceId: 'trace-1', corrId: 'corr-1' };
        for (const msgId of ['settled', 'still-deferred']) {
            congestionEpisodes.diagnostics({
                kind: 'congestion',
                carrier: 'rtc',
                cause: 'backpressured',
                action: 'defer',
                priority: 5,
                msgId,
                atMs: 2_000,
                ...trace
            });
        }
        congestionEpisodes.settlements.rtc({
            kind: 'attempt-settled',
            msgId: 'settled',
            traceId: 'trace-1',
            carrier: 'rtc',
            lane: 'volatile',
            atMs: 2_300,
            attemptId: 'attempt-2',
            outcome: 'sent',
            submissionAttempted: true,
            detail: undefined,
            willRetry: false
        });

        expect(facade.messages.readUsage().congestionEpisodes).toMatchObject({
            openEpisodes: 1,
            unrecordedSamples: 0,
            durationMs: { count: 1, sum: 300 }
        });
    });
});

describe('rallar.messages.readLinkEstimateDiagnostics', () => {
    let monotonicMs: number;

    function createLinkEstimates(): BrowserOutboundLinkEstimatesSink {
        return new BrowserOutboundLinkEstimatesSink({
            diagnostics: () => {},
            settlements: { ws: () => {}, rtc: () => {} },
            nowMonotonicMs: () => monotonicMs
        });
    }

    /** One acknowledged `receiver` send to `peer-a` on `carrier`, sent at 100 ms and received 40 ms later. */
    function stateAcknowledgedSend(linkEstimates: BrowserOutboundLinkEstimatesSink, carrier: 'ws' | 'rtc'): void {
        const stamp = { msgId: 'm1', traceId: 'trace-m1', carrier, lane: 'volatile', atMs: 9_000 } as const;
        const attemptId = toALOutboundEffectId(['send', 'm1', 'immediate', 'initial', 0, 'fingerprint']);
        const settlements: readonly ALDeliverySettlement[] = [
            { kind: 'attempt-started', ...stamp, attemptId },
            {
                kind: 'attempt-settled',
                ...stamp,
                attemptId,
                outcome: 'sent',
                submissionAttempted: true,
                detail: undefined,
                willRetry: false
            },
            {
                kind: 'acknowledgement',
                ...stamp,
                mode: 'receiver',
                confirmedHopPeerIds: [],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['peer-a'],
                confirmedRecipientPeerIds: ['peer-a'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true
            }
        ];
        monotonicMs = 100;
        linkEstimates.settlements[carrier](settlements[0]);
        linkEstimates.settlements[carrier](settlements[1]);
        monotonicMs = 140;
        linkEstimates.settlements[carrier](settlements[2]);
    }

    function connectWith(linkEstimates: BrowserOutboundLinkEstimatesSink): void {
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({ middleware: { linkEstimates } });
    }

    beforeEach(() => {
        resetRallarFacadeTestRuntime();
        monotonicMs = 0;
    });

    it('throws the not-connected error before the session connects, and again after it disconnects', async () => {
        const facade = createRallarTestFacade();

        expect(() => facade.messages.readLinkEstimateDiagnostics()).toThrow(NOT_CONNECTED);

        await facade.connect();
        await facade.disconnect();

        expect(() => facade.messages.readLinkEstimateDiagnostics()).toThrow(NOT_CONNECTED);
    });

    it('reads the idle baseline on a connect that has sent nothing: every estimate absent, no figure in its place', async () => {
        const facade = createRallarTestFacade();
        await facade.connect();

        const figures = facade.messages.readLinkEstimateDiagnostics();

        expect(figures).toEqual(createLinkEstimates().readReport());
        expect(figures).toMatchObject({ openMessages: 0, evictedOpenMessages: 0, unrecordedSamples: 0 });
        expect(figures.ws.firstAnswerLatency).toBeUndefined();
        expect(figures.ws.receiptLatency).toEqual({ hop: undefined, subtree: undefined, receiver: undefined, leader: undefined });
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.ws.loss.retransmittedShare).toBeUndefined();
        expect(figures.rtc.backpressure.deferredShare).toBeUndefined();
    });

    it('reads the connect\'s figures at the read: a WS receipt keyed by its mode, an RTC receipt by its mode and peer', async () => {
        const linkEstimates = createLinkEstimates();
        connectWith(linkEstimates);
        const facade = createRallarTestFacade();
        await facade.connect();
        stateAcknowledgedSend(linkEstimates, 'ws');
        stateAcknowledgedSend(linkEstimates, 'rtc');
        monotonicMs = 200;

        const figures = facade.messages.readLinkEstimateDiagnostics();

        expect(figures).toEqual(linkEstimates.readReport());
        expect(figures.ws.receiptLatency).toEqual({
            hop: undefined,
            subtree: undefined,
            receiver: { meanMs: 40, variationMs: 20, sampleCount: 1, lastSampleAgeMs: 60 },
            leader: undefined
        });
        expect(figures.rtc.receiptLatency).toEqual([
            { mode: 'receiver', peerId: 'peer-a', meanMs: 40, variationMs: 20, sampleCount: 1, lastSampleAgeMs: 60 }
        ]);
        expect(figures.ws.loss).toMatchObject({ firstAttemptCompletions: 1, retransmittedMessages: 0 });
        expect(figures.rtc.backpressure).toEqual({
            firstSends: 1,
            deferredFirstSends: 0,
            deferredShare: { mean: 0, sampleCount: 1, lastSampleAgeMs: 100 }
        });
    });

    it('reads the next connect\'s own estimates, with nothing of the connect before it', async () => {
        const earlier = createLinkEstimates();
        connectWith(earlier);
        const facade = createRallarTestFacade();
        await facade.connect();
        stateAcknowledgedSend(earlier, 'ws');
        expect(facade.messages.readLinkEstimateDiagnostics().ws.receiptLatency.receiver).toBeDefined();
        await facade.disconnect();

        connectWith(createLinkEstimates());
        await facade.connect();

        expect(facade.messages.readLinkEstimateDiagnostics()).toEqual(createLinkEstimates().readReport());
    });

    it('leaves the usage read as it was: no link estimate is in it, and a sample changes nothing it reads', async () => {
        const linkEstimates = createLinkEstimates();
        connectWith(linkEstimates);
        const facade = createRallarTestFacade();
        await facade.connect();
        const before = facade.messages.readUsage();

        stateAcknowledgedSend(linkEstimates, 'ws');
        const after = facade.messages.readUsage();

        expect(Object.keys(after).sort()).toEqual([
            'congestionEpisodes',
            'edgeOrder',
            'inbound',
            'limits',
            'orderedTrackRate',
            'ordering',
            'overloaded',
            'own',
            'publication',
            'repliesHeld',
            'replyWaitsOpen',
            'usage'
        ]);
        expect(after).toEqual(before);
    });
});
