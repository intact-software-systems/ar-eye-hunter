import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import { writeDistributedRunArtifactAnalysis } from '../../../../apps/rallar-black-box/scripts/write-distributed-run-artifact-analysis.ts';
import { computeRtcSignalingTrace } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import type { ApiJsonObject } from '../../../shared/api/api-json-value.ts';
import { createDistributedRunSnapshot } from './distributed-artifact-files-fixture.ts';

const pair = { localSessionId: 'private-a', peerSessionId: 'private-b' };
const answer = { senderId: pair.peerSessionId, msgId: 'private-response', traceId: 'private-trace' };

interface Source {
    readonly agentId?: string;
    readonly topic?: string;
}

function event(atEpochMs: number, data: ApiJsonObject, { agentId = 'a', topic = 'rallar.browser.rtc.signaling_diagnostics' }: Source = {}) {
    return {
        status: 'parsed' as const,
        lineNumber: 1,
        value: {
            agentId,
            kind: 'rtc-diagnostic',
            status: 'diagnostic',
            atEpochMs,
            value: { kind: 'diagnostic', connection: 'convergenceRtc', topic, atEpochMs, payload: { data } }
        }
    };
}
function lifetime(action: string, at: number, value: string) {
    const identity = { peerConnectionId: { status: 'observed', value }, channelId: { status: 'unavailable', reason: 'not-applicable' } };
    return event(at, { ...pair, kind: 'native-lifetime', action, native: { identity } });
}

function receiverEvents(connection: string | null) {
    const transport = { kind: 'signal-transport', disposition: 'submission', offerId: 'private-offer' };
    const events = [
        lifetime('created', 1, 'private-old'),
        lifetime('retiring', 8, 'private-old'),
        lifetime('created', 8, 'private-active'),
        lifetime('retiring', 20, 'private-active'),
        event(10, {
            ...transport,
            ...pair,
            signalType: 'Offer',
            senderId: pair.localSessionId,
            msgId: 'private-request',
            traceId: 'private-request',
            connectionGeneration: 7
        }),
        event(15, {
            ...transport,
            ...answer,
            localSessionId: pair.peerSessionId,
            peerSessionId: pair.localSessionId,
            signalType: 'Answer',
            connectionGeneration: 2
        }, { agentId: 'b' }),
        event(23, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' })
    ];
    return events.map((row) => ({ ...row, value: { ...row.value, value: { ...row.value.value, connection } } }));
}

interface Journals {
    readonly deadlines?: readonly number[];
    readonly browserClaims?: ReadonlyMap<string, string>;
}

function trace(
    extra: ReturnType<typeof event>[],
    connection: string | null = 'convergenceRtc',
    { deadlines = [], browserClaims }: Journals = {}
) {
    return computeRtcSignalingTrace({
        runId: 'run',
        browserClaims,
        events: [...receiverEvents(connection), ...extra],
        timings: [
            ...deadlines.map((expiresAtMs) => ({
                type: 'rallar.timing',
                component: 'rtc-signaling-queue',
                operation: 'queued',
                status: 'ok',
                atEpochMs: 15,
                durationMs: 0,
                traceId: answer.traceId,
                details: { ...answer, publisherId: 'private-publisher', queueAgeMs: 0, expiresAtMs }
            })),
            {
                type: 'rallar.timing',
                component: 'rtc-signaling-relay',
                operation: 'local-send',
                status: 'ok',
                sessionId: pair.localSessionId,
                traceId: answer.traceId,
                durationMs: 2,
                atEpochMs: 25,
                details: { ...answer, sentCount: 1, recipientCount: 1 }
            }
        ]
    });
}
it('identifies the offer receiver lifetime and cleanup without requiring an answer receipt', () => {
    const report = trace([]);
    expect(report.answerReceivers).toEqual([{
        negotiationIndex: 0,
        inbound: null,
        expiresAtMs: null,
        offerGeneration: 7,
        answerGeneration: 2,
        submittedAtEpochMs: 15,
        receiverAdmittedAtEpochMs: null,
        receiverConsumerReturnedAtEpochMs: null,
        receivedAtEpochMs: null,
        answererRetiringAtEpochMs: null,
        receiverCreatedAtEpochMs: 8,
        receiverRetiringAtEpochMs: 20,
        receiverCleanupAtEpochMs: 23,
        dequeuedAtEpochMs: null,
        socketSendObservedAtEpochMs: 25,
        publishedAtEpochMs: null,
        noLocalSocketCount: 0,
        outcome: 'socket-sent'
    }]);
    expect(JSON.stringify(report)).not.toContain('private-');
});
it('does not guess which overlapping receiver was active', () => {
    const report = trace([lifetime('created', 9, 'private-overlap')]);
    expect(report.answerReceivers).toMatchObject([{ receiverCreatedAtEpochMs: null, receiverRetiringAtEpochMs: null }]);
});

it('joins committed inbound admission only on the receiving agent and full message identity', () => {
    const diagnostic = 'rallar.browser.alm.inbound_diagnostics';
    const admission = {
        kind: 'admission-outcome',
        outcome: 'committed',
        reason: 'admitted',
        carrier: 'ws',
        typeId: 'rtc-signaling',
        fromPeerId: answer.senderId,
        msgId: answer.msgId,
        traceId: answer.traceId
    };
    const report = trace([
        event(16, admission, { agentId: 'b', topic: diagnostic }),
        event(17, { ...admission, traceId: 'other' }, { agentId: 'a', topic: diagnostic }),
        event(18, { ...admission, reason: 'duplicate' }, { agentId: 'a', topic: diagnostic }),
        event(19, admission, { agentId: 'a', topic: diagnostic })
    ]);
    expect(report.answerReceivers).toMatchObject([{ receiverAdmittedAtEpochMs: 19, receivedAtEpochMs: null }]);
});

it('requires an unambiguous sender before attributing a senderless consumer return', () => {
    const diagnostic = 'rallar.browser.alm.inbound_diagnostics';
    const identity = { carrier: 'ws', typeId: 'rtc-signaling', msgId: answer.msgId, traceId: answer.traceId };
    const admitted = { ...identity, kind: 'admission-outcome', outcome: 'committed', reason: 'admitted' };
    const events = [
        event(18, { ...admitted, fromPeerId: answer.senderId }, { agentId: 'a', topic: diagnostic }),
        event(20, { ...identity, kind: 'consumer-invocation', outcome: 'returned' }, { agentId: 'a', topic: diagnostic })
    ];
    expect(trace(events).answerReceivers).toMatchObject([{ receiverConsumerReturnedAtEpochMs: 20 }]);
    expect(trace([...events, event(18, { ...admitted, fromPeerId: 'other' }, { agentId: 'a', topic: diagnostic })]).answerReceivers)
        .toMatchObject([{ receiverConsumerReturnedAtEpochMs: null }]);
});

it('keeps cleanup and lifetimes scoped to the offering connection', () => {
    const wrong = event(3, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' });
    const report = trace([wrong, lifetime('created', 9, 'private-cross')], 'otherRtc');
    expect(report.answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: 23, receiverRetiringAtEpochMs: 20 }]);
});

it('bridges a missing connection only through an unambiguous receiver session', () => {
    const cleanup = event(31, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' });
    const lifecycle = event(3, { status: { sessionId: pair.localSessionId } }, { agentId: 'a', topic: 'rallar.browser.rtc.lifecycle' });
    expect(trace([cleanup], null).answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: null }]);
    expect(trace([cleanup, lifecycle], null).answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: 31, receiverRetiringAtEpochMs: 20 }]);
});

it('leaves cleanup and retirement unknown for conflicting session mappings', () => {
    const cleanup = event(31, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' });
    const lifecycle = event(3, { status: { sessionId: pair.localSessionId } }, { agentId: 'a', topic: 'rallar.browser.rtc.lifecycle' });
    const conflicting = event(4, { status: { sessionId: pair.localSessionId } }, { agentId: 'a', topic: 'rallar.browser.rtc.lifecycle' });
    conflicting.value.value.connection = 'otherRtc';
    expect(trace([cleanup, lifecycle, conflicting], null).answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: null, receiverRetiringAtEpochMs: null }]);
});

const topic = 'rallar.browser.alm.inbound_diagnostics';
const admitted = {
    kind: 'admission-outcome',
    outcome: 'committed',
    reason: 'admitted',
    typeId: 'rtc-signaling',
    carrier: 'ws',
    msgId: answer.msgId,
    traceId: answer.traceId,
    fromPeerId: answer.senderId
};
const claimed = {
    lane: 'volatile',
    payloadKind: 'dispatch-local',
    effectId: 'dispatch:private-b:private-response',
    workerId: 'private-worker',
    attempts: 1,
    msgId: answer.msgId
};
it('traces a volatile decision and settlement without assuming a consumer return', () => {
    const evidence = trace([
        event(16, admitted, { topic }),
        event(18, { ...claimed, kind: 'dispatch-decision', disposition: 'expired' }, { topic }),
        event(19, { ...claimed, kind: 'claim-settled', durationMs: 1, queueWaitMs: 2 }, { topic }),
        event(20, { kind: 'effect-drain', lane: 'volatile', claimedEffectIds: [claimed.effectId], deferred: [], durationMs: 3 }, { topic })
    ]);
    expect(evidence.answerReceivers[0].inbound).toMatchObject({
        decisionAtEpochMs: 18,
        disposition: 'expired',
        settledAtEpochMs: 19,
        queueWaitMs: 2,
        claimedDrains: 1,
        deferredDrains: 0
    });
    expect(JSON.stringify(evidence)).not.toContain('private-');
});

it('clips overlapping same-agent gap pulls and counts competing claims until cleanup without inferring a lost answer', () => {
    const other = { ...claimed, effectId: 'private-other', msgId: 'other' };
    const pull = { feature: 'group', operation: 'delta-apply', result: 'gap-pull', durationMs: 5 };
    const state = { topic: 'rallar.browser.state-read' };
    const evidence = trace([
        event(16, admitted, { topic }),
        event(18, pull, state),
        event(19, pull, { ...state, agentId: 'b' }),
        event(25, pull, state),
        event(18, { ...other, kind: 'dispatch-decision', typeId: 'group-state.event', disposition: 'port-returned' }, { topic }),
        event(19, { ...other, kind: 'claim-settled', durationMs: 2, queueWaitMs: 2 }, { topic }),
        event(20, { kind: 'effect-drain', lane: 'volatile', claimedEffectIds: [other.effectId], deferred: [{ effectId: claimed.effectId }], durationMs: 3 }, {
            topic
        }),
        event(21, { ...admitted, msgId: 'second' }, { topic }),
        event(32, { ...admitted, msgId: 'third' }, { topic })
    ]);
    expect(evidence.answerReceivers[0].inbound).toMatchObject({
        decisionAtEpochMs: null,
        settledAtEpochMs: null,
        groupStateClaims: 1,
        groupStateClaimMs: 2,
        gapPullBusyMs: 5,
        windowEndAtEpochMs: 23,
        lastInboundAtEpochMs: 32,
        laterRtcAdmissions: 1,
        deferredDrains: 1,
        claimedDrains: 0
    });
});

it('keeps unrelated malformed admission identities from stopping analysis', () => {
    const report = trace([event(17, { ...admitted, msgId: '\ud800' }, { topic }), event(18, admitted, { topic })]);
    expect(report.answerReceivers[0].receiverAdmittedAtEpochMs).toBe(18);
});

it('does not join observations for an earlier dispatch with the same effect key', () => {
    const report = trace([
        event(14, { ...claimed, kind: 'dispatch-decision', disposition: 'port-returned' }, { topic }),
        event(14, { ...claimed, kind: 'claim-settled', durationMs: 1, queueWaitMs: 2 }, { topic }),
        event(18, admitted, { topic })
    ]);
    expect(report.answerReceivers[0].inbound).toMatchObject({ decisionAtEpochMs: null, settledAtEpochMs: null });
});

it('reports only a consistent server deadline without inferring expiry', () => {
    expect(trace([], undefined, { deadlines: [28, 28] }).answerReceivers[0]).toMatchObject({ expiresAtMs: 28, outcome: 'socket-sent' });
    expect(trace([], undefined, { deadlines: [28, 29] }).answerReceivers[0].expiresAtMs).toBeNull();
});

it('takes the earliest unambiguous later RTC return before cleanup on the receiver', () => {
    const next = { ...admitted, msgId: 'next' };
    const returned = { ...next, kind: 'consumer-invocation', outcome: 'returned' };
    const rows = [
        event(16, admitted, { topic }),
        event(17, next, { topic }),
        event(18, returned, { topic, agentId: 'b' }),
        event(16, returned, { topic }),
        event(22, { ...admitted, msgId: 'last' }, { topic }),
        event(24, { ...returned, msgId: 'last' }, { topic })
    ];
    expect(trace(rows).answerReceivers[0].inbound?.firstLaterRtcConsumerReturnedAtEpochMs).toBeNull();
    const observations = [
        ...rows.slice(0, 3),
        event(22, returned, { topic }),
        event(18, { ...admitted, msgId: 'fast' }, { topic }),
        event(20, { ...returned, msgId: 'fast' }, { topic })
    ];
    expect(trace(observations).answerReceivers[0].inbound?.firstLaterRtcConsumerReturnedAtEpochMs).toBe(20);
    expect(
        trace([...observations, event(18, { ...admitted, msgId: 'fast', fromPeerId: 'another' }, { topic })]).answerReceivers[0].inbound
            ?.firstLaterRtcConsumerReturnedAtEpochMs
    ).toBe(22);
});

const queued = { effectId: claimed.effectId, stage: 'queued', atEpochMs: 15, expiresAtMs: 20 };
const selector = { pages: 0, newPages: 0, visits: 0 };
const expired = { ...queued, selector, stage: 'expired-unclaimed', atEpochMs: 21 };

it('reads per-agent journals only from the selected fleet and exports no effect identities', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'rtc-receiver-'));
    onTestFinished(() => rm(artifactDir, { recursive: true, force: true }));
    const outDir = join(artifactDir, 'analysis');
    const run = createDistributedRunSnapshot({ distributedRunId: 'dist', controlRunId: 'run', state: 'failed', agentIds: ['a', 'b'] });
    const events = [...receiverEvents('convergenceRtc'), event(16, admitted, { topic })];
    await writeFile(join(artifactDir, 'distributed-run.json'), JSON.stringify(run));
    await writeFile(join(artifactDir, 'events.jsonl'), events.map((row) => JSON.stringify(row.value)).join('\n'));
    await writeFile(join(artifactDir, 'browser-claims-a.jsonl'), [queued, expired].map((row) => JSON.stringify(row)).join('\n'));
    for (const browserClaimsDir of [undefined, artifactDir]) {
        await writeDistributedRunArtifactAnalysis({ artifactDir, outDir, generatedAtEpochMs: 200, browserClaimsDir });
        const text = await readFile(join(outDir, 'rtc-signaling.json'), 'utf8');
        expect(text).not.toContain('private-');
        expect(JSON.parse(text).answerReceivers[0].inbound.claim?.stage).toBe(browserClaimsDir && 'expired-unclaimed');
    }
});

function claimTrace(rows: object[], extra: ReturnType<typeof event>[] = []) {
    const events = [event(16, admitted, { topic }), ...extra];
    return trace(
        events,
        undefined,
        {
            deadlines: [19],
            browserClaims: new Map([
                ['a', rows.map((row) => JSON.stringify(row)).join('\n')],
                ['b', [queued, expired].map((row) => JSON.stringify(row)).join('\n')]
            ])
        }
    );
}

it('keeps the observed browser expiry independent of the server deadline and the last inbound event', () => {
    const report = claimTrace([queued, expired]);
    expect(report.answerReceivers[0]).toMatchObject({
        expiresAtMs: 19,
        inbound: { claim: { stage: 'expired-unclaimed', queuedAtEpochMs: 15, atEpochMs: 21, expiresAtMs: 20 }, disposition: null }
    });
    expect(JSON.stringify(report)).not.toContain('private-');
});

it('distinguishes pending, claimed and incomplete evidence without inferring expiry from silence', () => {
    for (const [stage, atEpochMs] of [['queued', 15], ['claimed', 17], ['pending-at-teardown', 23]] as const) {
        const rows = stage === 'queued' ? [queued] : [queued, { ...queued, selector, stage, atEpochMs }];
        expect(claimTrace(rows).answerReceivers[0].inbound?.claim).toMatchObject({ stage, queuedAtEpochMs: 15, atEpochMs, expiresAtMs: 20 });
    }
});

it('records eligibility and deferral separately from an observed removal before the deadline', () => {
    const report = claimTrace([queued, { ...queued, stage: 'row-visit' }, { ...queued, stage: 'claimable', atEpochMs: 16 }, {
        ...queued,
        stage: 'deferred',
        atEpochMs: 17
    }, {
        ...queued,
        selector: { ...selector, visits: 2 },
        stage: 'removed-unclaimed',
        atEpochMs: 18
    }]);
    expect(report.answerReceivers[0].inbound?.claim).toMatchObject({
        firstClaimableAtEpochMs: 16,
        firstDeferredAtEpochMs: 17,
        stage: 'removed-unclaimed',
        atEpochMs: 18
    });
});

it('preserves an observed non-expiry removal even when the work clock passed the deadline', () => {
    const report = claimTrace([queued, { ...expired, stage: 'removed-unclaimed' }]);
    expect(report.answerReceivers[0].inbound?.claim?.stage).toBe('removed-unclaimed');
});

it('leaves the claim unknown for other agents, malformed, contradictory or reused effect evidence', () => {
    for (
        const rows of [
            [],
            [expired],
            [queued, queued],
            [queued, expired, expired],
            [queued, { ...expired, atEpochMs: 18 }],
            [queued, {
                ...expired,
                expiresAtMs: 21
            }],
            [queued, { ...expired, stage: 'private-unknown' }],
            [queued, { ...expired, extra: true }]
        ]
    ) {
        expect(claimTrace(rows).answerReceivers[0].inbound?.claim).toBeNull();
    }
    const reused = event(17, { ...admitted, traceId: 'other' }, { topic });
    expect(claimTrace([queued, expired], [reused]).answerReceivers[0].inbound?.claim).toBeNull();
});

it('withholds conflicting unclaimed outcomes while retaining the independent claim evidence', () => {
    const returned = event(17, { ...admitted, kind: 'consumer-invocation', outcome: 'returned' }, { topic });
    const settled = event(18, { ...claimed, kind: 'claim-settled', durationMs: 1, queueWaitMs: 1 }, { topic });
    const decision = event(17, { ...claimed, kind: 'dispatch-decision', disposition: 'expired' }, { topic });
    const drain = event(18, { kind: 'effect-drain', lane: 'volatile', claimedEffectIds: [claimed.effectId] }, { topic });
    expect(claimTrace([queued, expired], [returned, settled]).answerReceivers[0]).toMatchObject({
        receiverConsumerReturnedAtEpochMs: 17,
        inbound: { settledAtEpochMs: 18, claim: null }
    });
    for (const evidence of [[returned], [settled], [decision], [drain], [decision, decision], [settled, settled]]) {
        for (const stage of ['expired-unclaimed', 'removed-unclaimed', 'pending-at-teardown']) {
            expect(claimTrace([queued, { ...expired, stage }], evidence).answerReceivers[0].inbound?.claim).toBeNull();
        }
        const compatible = claimTrace([queued, { ...queued, selector, stage: 'claimed' }], evidence);
        expect(compatible.answerReceivers[0].inbound?.claim?.stage).toBe('claimed');
    }
});

it('separates page opportunities from visits, not-due and skipped expired work on the queue clock', () => {
    const rows = [
        queued,
        { ...queued, stage: 'page-start' },
        { ...queued, stage: 'new-page-start', atEpochMs: 16 },
        { ...queued, stage: 'row-visit', atEpochMs: 17 },
        { ...queued, stage: 'not-due', atEpochMs: 18 },
        { ...queued, stage: 'expired-skip', atEpochMs: 20 }
    ];
    const counts = { pages: 5, newPages: 2, visits: 2 };
    expect(claimTrace([...rows, { ...expired, selector: counts }]).answerReceivers[0].inbound?.claim).toMatchObject({
        stage: 'expired-unclaimed',
        firstPageAtEpochMs: 15,
        firstNewPageAtEpochMs: 16,
        firstVisitAtEpochMs: 17,
        firstNotDueAtEpochMs: 18,
        firstExpiredSkipAtEpochMs: 20,
        selector: counts
    });
    for (
        const invalid of [{ ...counts, visits: 0 }, { ...counts, visits: 1 }, { ...counts, newPages: 6 }, { ...counts, visits: 1.5 }, {
            ...counts,
            extra: true
        }]
    ) {
        expect(claimTrace([...rows, { ...expired, selector: invalid }]).answerReceivers[0].inbound?.claim).toBeNull();
    }
    expect(claimTrace([queued, rows[4], expired]).answerReceivers[0].inbound?.claim).toBeNull();
    expect(claimTrace([queued, expired]).answerReceivers[0].inbound?.claim).toMatchObject({ selector, firstVisitAtEpochMs: null });
});

it('unions volatile worker drains in the admission window including batches ending after cleanup', () => {
    const drain = { kind: 'effect-drain', lane: 'volatile', durationMs: 4 };
    const evidence = trace([
        event(16, admitted, { topic }),
        event(25, drain, { topic }),
        event(19, drain, { topic }),
        event(18, drain, { topic }),
        event(21, drain, { topic, agentId: 'b' }),
        event(21, { ...drain, lane: 'checkpoint' }, { topic })
    ]);
    expect(evidence.answerReceivers[0].inbound).toMatchObject({ workerBusyMs: 5, windowEndAtEpochMs: 23 });
});

it('exposes the targeted selector delay independently of selector visits', () => {
    const delay = { ...queued, stage: 'selector-delay', atEpochMs: 16 };
    expect(claimTrace([queued, delay, expired]).answerReceivers[0].inbound?.claim).toMatchObject({
        firstSelectorDelayAtEpochMs: 16,
        firstVisitAtEpochMs: null,
        stage: 'expired-unclaimed'
    });
    expect(claimTrace([queued, expired]).answerReceivers[0].inbound?.claim?.firstSelectorDelayAtEpochMs).toBeNull();
    const page = { ...queued, stage: 'page-start' };
    const terminal = { ...expired, selector: { ...selector, pages: 1 } };
    expect(claimTrace([queued, page, delay, terminal]).answerReceivers[0].inbound?.claim).toBeNull();
    expect(claimTrace([queued, delay, delay, expired]).answerReceivers[0].inbound?.claim).toBeNull();
});
