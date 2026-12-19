import { expect, it } from 'vitest';

import { computeRtcTeardownReport } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-teardown-report.ts';

function agent(agentId: string, replayed = false) {
    function event(atEpochMs: number, topic: string, payload: object) {
        return JSON.stringify({
            agentId,
            replayed,
            atEpochMs,
            status: 'event',
            value: { topic, connection: 'convergenceRtc', payload }
        });
    }
    return {
        event,
        release: (at: number, barrierId: string, layoutStatus = 'ready') =>
            event(at, 'rallar.bb.barrier.resolved', {
                barrierId,
                resolution: { outcome: 'released', layoutStatus }
            }),
        observed: (at: number, topic: string, data: object = {}) => event(at, 'rallar.browser.' + topic, { data })
    };
}

const fast = agent('private-fast');
const slow = agent('private-slow');
const closing = { topic: 'black-box.convergence.closing', marker: 'same-room-positive-control' };

it('joins desired lane closures to earlier counterpart cleanup across interleaved local events', async () => {
    const lines = [
        fast.observed(3, 'rtc.signaling_diagnostics', { localSessionId: 'private-session' }),
        fast.release(10, 'closing-layout-2'),
        fast.observed(11, 'realtime.send_completed', { status: 'sent' }),
        fast.observed(12, 'cleanup.started'),
        slow.observed(4, 'formation.changed', { room: { desiredPeerIds: ['private-session'] } }),
        slow.observed(5, 'realtime.send_completed', { status: 'sent' }),
        slow.release(6, 'closing-layout-1', 'incomplete'),
        slow.observed(14, 'rtc.lifecycle', { kind: 'lane-close', peerId: 'private-session' }),
        slow.observed(15, 'rtc.lifecycle', { kind: 'lane-close', peerId: 'not-desired' }),
        slow.release(16, 'closing-layout-2'),
        slow.observed(17, 'realtime.message', closing),
        slow.observed(18, 'realtime.message', closing),
        slow.observed(19, 'cleanup.started')
    ];
    const report = await computeRtcTeardownReport({ lines, apiTimings: [], runId: 'run', expectedAgents: 2 });
    expect(report).toMatchObject({
        observedAgents: 2,
        cleanupAgents: 2,
        closingLayoutAgents: 2,
        firstCleanupAtEpochMs: 12,
        firstCleanupAfterLastClosingLayoutMs: -4,
        closingSendAgents: 1,
        closingReceiptAgents: 1,
        outcomesCollectedAgents: 0,
        desiredLaneCloses: 1,
        desiredLaneClosesAfterPeerCleanup: 1,
        affectedClosingSenders: 0,
        affectedWithoutClosingSend: 1,
        malformedRows: 0
    });
    expect(JSON.stringify(report)).not.toContain('private');
});

it('counts outcome releases before local cleanup even when the recipe never reached closing sends', async () => {
    const lines = [
        slow.release(9, 'outcomes-collected'),
        slow.observed(10, 'cleanup.started'),
        fast.release(7, 'outcomes-collected'),
        fast.observed(8, 'cleanup.started'),
        fast.observed(6, 'realtime.message', { ...closing, marker: 'other' })
    ];
    expect(await computeRtcTeardownReport({ lines, apiTimings: [], runId: 'run', expectedAgents: 2 })).toMatchObject({
        outcomesCollectedAgents: 2,
        cleanupBeforeOutcomeReleaseAgents: 0,
        closingReceiptAgents: 0,
        firstCleanupAfterLastClosingLayoutMs: null,
        missingClosingLayoutAgents: 2
    });
});

it('leaves incomplete captures unresolved and rejects wrong-run and broken evidence', async () => {
    const lines = [
        fast.observed(1, 'realtime.send_completed', { status: 'sent' }),
        fast.observed(2, 'cleanup.started'),
        fast.release(3, 'outcomes-collected'),
        '{',
        JSON.stringify({ runId: 'other' })
    ];
    expect(await computeRtcTeardownReport({ lines, apiTimings: [], runId: 'run', expectedAgents: 2 })).toMatchObject({
        firstCleanupAfterLastClosingLayoutMs: null,
        missingClosingLayoutAgents: 2,
        openingSendAgents: 0,
        cleanupBeforeOutcomeReleaseAgents: 1,
        malformedRows: 2
    });
});

const roomRef = { groupId: 'private-room', applicationId: 'app', workspaceId: 'workspace' };
const opening = { groupRevision: 80, presenceRevision: 8, version: 4, state: 'active' };
const promoted = { ...opening, groupRevision: 82, version: 5 };
const promotion = {
    type: 'rallar.timing',
    component: 'group-topology-publication',
    operation: 'promote',
    status: 'ok',
    traceId: 'private-trace',
    ...roomRef,
    atEpochMs: 31,
    details: { planned: 'group=82;presence=8;version=5;state=active', outcome: 'promoted' }
};
const initial = { ...promotion, atEpochMs: 4, details: { ...promotion.details, planned: 'group=80;presence=8;version=4;state=active' } };
const rtt = {
    type: 'rallar.timing',
    component: 'app-inbox-handler',
    operation: 'RTC_RTT_SUBMIT',
    status: 'ok',
    traceId: promotion.traceId,
    atEpochMs: 29
};
function send(acceptedLayoutIdentity: object, desiredPeerIds: string[]) {
    return { status: 'sent', roomRef, selection: { room: { acceptedLayoutIdentity, desiredPeerIds } } };
}
const paired = [
    fast.release(10, 'opening-layout-1'),
    fast.observed(11, 'realtime.send_completed', send(opening, ['private-one', 'two'])),
    fast.observed(12, 'realtime.message', { ...closing, topic: 'black-box.convergence.opening' }),
    fast.release(50, 'closing-layout-1'),
    fast.observed(51, 'realtime.send_completed', send(promoted, ['two', 'three'])),
    fast.observed(52, 'realtime.message', closing)
];

async function readLayout(rows: object[], lines = paired, expectedAgents = 1) {
    const apiTimings = rows.map((row) => JSON.stringify(row));
    return (await computeRtcTeardownReport({ lines, apiTimings, runId: 'run', expectedAgents })).layout;
}

it('links a room promotion to earlier RTT work by trace and compares desired edges at the actual sends', async () => {
    const report = await readLayout([
        initial,
        promotion,
        rtt,
        { ...promotion, workspaceId: 'other', atEpochMs: 22 },
        { ...promotion, atEpochMs: 60 },
        { ...promotion, details: { ...promotion.details, outcome: 'replay' } }
    ]);
    expect(report).toMatchObject({
        pairedSendAgents: 1,
        changedLayoutAgents: 1,
        desired: { changedAgents: 1, addedDirectedEdges: 1, removedDirectedEdges: 1 },
        sent: { pairedAgents: 0 },
        openingReceiptAgents: 1,
        commonWindowMs: 40,
        closingControl: { readyAtSendAgents: 0, unknownReadinessAgents: 1, allReceivedAfterFirstReleaseMs: null },
        longestPromotionFreeMs: 20,
        opening,
        closing: promoted,
        promotions: [{ afterOpeningMs: 20, layout: promoted, rtt: 'matched', rttLeadMs: 2 }]
    });
    expect(JSON.stringify(report)).not.toContain('private');
});

it('distinguishes an unchanged peer set from an unchanged layout, and never infers RTT from proximity', async () => {
    const lines = [...paired.slice(0, 4), fast.observed(51, 'realtime.send_completed', send(promoted, ['two', 'private-one']))];
    expect(await readLayout([promotion, { ...rtt, traceId: 'other' }], lines)).toMatchObject({
        changedLayoutAgents: 1,
        desired: { changedAgents: 0 },
        promotions: [{ rtt: 'unmatched', rttLeadMs: null }]
    });
    expect((await readLayout([promotion, rtt, rtt])).promotions).toMatchObject([{ rtt: 'ambiguous' }]);
    expect((await readLayout([promotion, { ...rtt, atEpochMs: 32 }])).promotions).toMatchObject([{ rtt: 'unmatched' }]);
});

it('does not infer stability from absent or incomplete timing, missing releases or duplicate sends', async () => {
    expect(await readLayout([])).toMatchObject({ longestPromotionFreeMs: null, promotions: null });
    expect(await readLayout([rtt])).toMatchObject({ longestPromotionFreeMs: null });
    for (const lines of [paired.slice(1), [...paired, paired[1]]]) {
        expect(await readLayout([promotion], lines)).toMatchObject({ pairedSendAgents: 0, commonWindowMs: null, promotions: null });
    }
});

it('compares only successful target results and keeps incomplete observations separate', async () => {
    const sent = (peerId: string) => ({ peerId, result: { status: 'sent' } });
    const dropped = { peerId: 'b', result: { status: 'dropped' } };
    const data = { ...send(opening, ['a', 'b']), peerIds: ['a', 'b'] };
    const first = fast.observed(11, 'realtime.send_completed', { ...data, results: [sent('a'), dropped] });
    const last = fast.observed(51, 'realtime.send_completed', { ...data, results: [sent('b'), sent('a')] });
    const report = await readLayout([initial], [paired[0], first, paired[3], last]);
    expect(report).toMatchObject({
        sent: { pairedAgents: 1, changedAgents: 1, addedDirectedEdges: 1, removedDirectedEdges: 0 },
        desired: { changedAgents: 0 },
        longestPromotionFreeMs: 40,
        promotions: []
    });
    const invalid = fast.observed(51, 'realtime.send_completed', { ...data, results: [sent('a'), { peerId: 'b', result: { status: 'bogus' } }] });
    expect((await readLayout([initial], [paired[0], first, paired[3], invalid])).sent.pairedAgents).toBe(0);
    const incomplete = fast.observed(51, 'realtime.send_completed', { ...data, results: [sent('a')] });
    expect((await readLayout([initial], [paired[0], first, paired[3], incomplete])).sent.pairedAgents).toBe(0);
});

it('requires a unique opening promotion for stable observation, including RTT before the common window', async () => {
    const rows = [{ ...rtt, atEpochMs: 2 }, initial, promotion];
    expect((await readLayout(rows)).openingPromotion).toMatchObject({ layout: opening, afterOpeningMs: -7, rtt: 'matched', rttLeadMs: 2 });
    for (const ambiguous of [[promotion], [...rows, initial], [...rows, { ...initial, atEpochMs: 7, details: { ...initial.details, planned: 'invalid' } }]]) {
        expect(await readLayout(ambiguous)).toMatchObject({ openingPromotion: null, longestPromotionFreeMs: null });
    }
});

it('never treats a tombstone or a duplicated desired identity as a valid active send snapshot', async () => {
    for (const malformed of [send({ ...opening, state: 'removed' }, ['a']), send(opening, ['a', 'a'])]) {
        const lines = [paired[0], fast.observed(11, 'realtime.send_completed', malformed), ...paired.slice(2)];
        expect((await readLayout([initial, promotion], lines)).pairedSendAgents).toBe(0);
    }
});

const acceptedWork = {
    ...promotion,
    component: 'rtc-topology-work',
    operation: 'recompute',
    durationMs: 1,
    atEpochMs: 30,
    details: {
        workKind: 'rtt-refresh',
        decision: 'accepted',
        outcome: 'write',
        reason: 'layout-at-minimum-age',
        layoutAgeMs: 16300,
        planChange: 'reshape',
        reshapeReason: 'refinement',
        groupRevision: 82,
        presenceRevision: 8,
        overlayVersion: 5
    }
};

it('attributes opening and later promotions to committed decisions independently of RTT handler coincidence', async () => {
    const first = {
        ...acceptedWork,
        atEpochMs: 3,
        details: { ...acceptedWork.details, groupRevision: 80, overlayVersion: 4 }
    };
    const report = await readLayout([promotion, initial, acceptedWork, first]);
    expect(report.openingPromotion?.work).toEqual(first.details);
    expect(report.promotions).toMatchObject([{ rtt: 'unmatched', work: acceptedWork.details }]);
    expect(JSON.stringify(report)).not.toContain('private');
});

it('keeps the cause unknown for missing, ambiguous, late or inconsistent recomputes', async () => {
    const details = acceptedWork.details;
    for (
        const rows of [
            [],
            [acceptedWork, acceptedWork],
            [{ ...acceptedWork, atEpochMs: 32 }],
            [{ ...acceptedWork, traceId: 'other' }],
            [{ ...acceptedWork, workspaceId: 'other' }],
            [{ ...acceptedWork, details: { ...details, decision: 'skipped-unchanged' } }],
            [{ ...acceptedWork, details: { ...details, groupRevision: 81 } }],
            [{ ...acceptedWork, details: { ...details, presenceRevision: 9 } }],
            [{ ...acceptedWork, details: { ...details, overlayVersion: 6 } }]
        ]
    ) {
        const report = await readLayout([initial, promotion, rtt, ...rows]);
        expect(report.promotions).toMatchObject([{ rtt: 'matched', work: null }]);
    }
});

it('does not attribute a state-less work row to a removal or a reused promotion tuple', async () => {
    const removal = {
        ...promotion,
        atEpochMs: 32,
        details: { ...promotion.details, planned: 'group=82;presence=8;version=5;state=removed' }
    };
    const removed = await readLayout([initial, acceptedWork, removal]);
    expect(removed.promotions).toMatchObject([{ layout: { state: 'removed' }, work: null }]);
    for (const duplicate of [removal, promotion]) {
        const ambiguous = await readLayout([initial, acceptedWork, promotion, duplicate, rtt]);
        expect(ambiguous.promotions).toMatchObject([{ rtt: 'matched', work: null }, { rtt: 'matched', work: null }]);
    }
    const distinct = await readLayout([initial, acceptedWork, promotion, { ...removal, traceId: 'other' }]);
    expect(distinct.promotions).toMatchObject([{ work: acceptedWork.details }, { work: null }]);
});

const firstAgent = { agent: fast, session: 'private-a', peer: 'private-b' };
const secondAgent = { agent: slow, session: 'private-b', peer: 'private-a' };

interface TransitionInput {
    readonly acceptedAt: number;
    readonly control?: { release: number; receipt: number; };
    readonly firstLayout?: typeof opening;
}

function transition(
    { agent, session, peer }: typeof firstAgent,
    { acceptedAt, control = { release: 50, receipt: 53 }, firstLayout = opening }: TransitionInput
) {
    const room = { acceptedLayoutIdentity: promoted, desiredPeerIds: [peer], readyPeerIds: [peer], state: 'open' };
    return [
        agent.observed(2, 'rtc.signaling_diagnostics', { localSessionId: session }),
        agent.release(10, 'opening-layout-1'),
        agent.observed(11, 'realtime.send_completed', send(firstLayout, [peer])),
        agent.observed(acceptedAt, 'formation.changed', { roomRef, room }),
        agent.release(control.release, 'closing-layout-1'),
        agent.observed(51, 'realtime.send_completed', {
            ...send(promoted, [peer]),
            selection: { source: 'room-ready', room },
            peerIds: [peer],
            results: [{ peerId: peer, result: { status: 'sent' } }]
        }),
        agent.event(control.receipt, 'rallar.browser.realtime.message', { roomRef, remotePeerId: peer, data: closing })
    ];
}

const firstSide = transition(firstAgent, { acceptedAt: 33 });
const secondSide = transition(secondAgent, { acceptedAt: 34 });

it('measures closing readiness and directed delivery without requiring a layout change or promotion trace', async () => {
    const lines = [
        ...transition(firstAgent, { acceptedAt: 8, firstLayout: promoted }),
        ...transition(secondAgent, { acceptedAt: 9, firstLayout: promoted, control: { release: 49, receipt: 52 } })
    ];
    const input = { apiTimings: [], runId: 'run', expectedAgents: 2 };
    const { layout } = await computeRtcTeardownReport({ ...input, lines });
    expect(layout.postPromotion).toBeNull();
    expect(layout.closingControl).toEqual({
        reciprocal: true,
        connected: true,
        readyAtSendAgents: 2,
        unknownReadinessAgents: 0,
        desiredEdges: 2,
        sentEdges: 2,
        receivedEdges: 2,
        allReceivedAfterFirstReleaseMs: 4
    });
    expect((await computeRtcTeardownReport({ ...input, lines: firstSide })).layout.closingControl).toBeNull();
    const disagreement = [...firstSide, ...secondSide.slice(0, -2), slow.observed(51, 'realtime.send_completed', send(opening, ['private-a']))];
    expect((await computeRtcTeardownReport({ ...input, lines: disagreement })).layout.closingControl).toBeNull();
});

it('distinguishes a connecting selection from contradictory room-ready targets', async () => {
    const room = { acceptedLayoutIdentity: promoted, desiredPeerIds: ['private-b'], readyPeerIds: [], state: 'connecting' };
    const status = { status: 'no-peers', roomRef, peerIds: [], results: [] };
    const pending = fast.observed(51, 'realtime.send_completed', { ...status, selection: { source: 'room-ready', room } });
    const inconsistent = slow.observed(51, 'realtime.send_completed', {
        ...status,
        selection: { source: 'room-ready', room: { ...room, desiredPeerIds: ['private-a'], readyPeerIds: ['private-a'], state: 'open' } }
    });
    const lines = [...firstSide.slice(0, -2), pending, ...secondSide.slice(0, -2), inconsistent];
    const { layout } = await computeRtcTeardownReport({ lines, apiTimings: [], runId: 'run', expectedAgents: 2 });
    expect(layout.closingControl).toMatchObject({ readyAtSendAgents: 0, unknownReadinessAgents: 1, sentEdges: 0 });

    const mixed = [
        ...firstSide.slice(0, -2),
        fast.observed(49, 'rtc.lifecycle', { kind: 'lane-close', peerId: 'private-b' }),
        pending,
        ...transition(secondAgent, { acceptedAt: 34, control: { release: 48, receipt: 53 } }).slice(0, -1)
    ];
    expect(await computeRtcTeardownReport({ lines: mixed, apiTimings: [], runId: 'run', expectedAgents: 2 })).toMatchObject({
        closingSendAgents: 1,
        affectedClosingSenders: 0,
        affectedWithoutClosingSend: 1,
        layout: { closingControl: { desiredEdges: 2, sentEdges: 1, readyAtSendAgents: 1, unknownReadinessAgents: 0 } }
    });
});

async function measure(lines: string[], timings: object[] = [initial, promotion]) {
    return (await readLayout(timings, lines, 2)).postPromotion;
}

it('measures final observed common readiness from promotion, restarting after a regression and verifying both directed receipts', async () => {
    const room = { acceptedLayoutIdentity: promoted, desiredPeerIds: ['private-b'], readyPeerIds: [], state: 'connecting' };
    const report = await measure([
        ...firstSide,
        ...secondSide,
        fast.observed(43, 'formation.changed', { roomRef, room: { ...room, state: 'open', readyPeerIds: ['private-b'] } }),
        fast.observed(39, 'formation.changed', { roomRef, room }),
        fast.observed(45, 'formation.changed', { roomRef: { ...roomRef, workspaceId: 'other' }, room })
    ]);
    expect(report).toEqual({
        phase: 'common-window',
        acceptedAgents: 2,
        allAcceptedMs: 3,
        readyAgents: 2,
        readyAtSendWithoutPriorConfirmationAgents: 0,
        formationReadyAgents: 2,
        allReadyMs: 12,
        observedReadyUntilClosingMs: 8,
        desiredEdges: 2,
        sentEdges: 2,
        receivedEdges: 2,
        allReceivedMs: 22
    });
    expect(JSON.stringify(report)).not.toContain('private');
});

it('requires the actual peer and room on closing receipts and independent formation evidence before closing', async () => {
    const rows = [
        ...firstSide.slice(0, -1),
        ...secondSide.filter((_, index) => index !== 3),
        fast.event(53, 'rallar.browser.realtime.message', { roomRef, remotePeerId: 'other', data: closing }),
        fast.event(53, 'rallar.browser.realtime.message', { roomRef: { ...roomRef, applicationId: 'other' }, remotePeerId: 'private-b', data: closing }),
        fast.event(37, 'rallar.browser.realtime.message', { roomRef, remotePeerId: 'private-b', data: closing })
    ];
    expect(await measure(rows)).toMatchObject({
        readyAgents: 1,
        allReadyMs: null,
        allAcceptedMs: null,
        observedReadyUntilClosingMs: null,
        receivedEdges: 1,
        allReceivedMs: null
    });
    expect(await measure([...rows, slow.observed(14, 'rtc.signaling_diagnostics', { localSessionId: 'extra' })]))
        .toMatchObject({ receivedEdges: 0, allReceivedMs: null });
    expect(await measure(rows, [initial, promotion, promotion])).toBeNull();
    expect(await measure(rows, [initial])).toBeNull();
    expect(await measure(firstSide)).toBeNull();
});

it('invalidates observed readiness when a desired lane closes and excludes replayed receipts', async () => {
    const rows = [
        ...firstSide.slice(0, -1),
        ...secondSide,
        fast.observed(42, 'rtc.lifecycle', { kind: 'lane-close', peerId: 'private-b' }),
        agent('private-fast', true).event(53, 'rallar.browser.realtime.message', { roomRef, remotePeerId: 'private-b', data: closing })
    ];
    expect(await measure(rows)).toMatchObject({
        allReadyMs: null,
        readyAgents: 1,
        readyAtSendWithoutPriorConfirmationAgents: 1,
        receivedEdges: 1,
        allReceivedMs: null
    });
});

it('does not credit closing receipts before promotion even when the closing barrier released earlier', async () => {
    const control = { release: 28, receipt: 30 };
    const early = [
        ...transition(firstAgent, { acceptedAt: 33, control }),
        ...transition(secondAgent, { acceptedAt: 34, control })
    ];
    const timings = [initial, promotion];
    const report = await readLayout(timings, early, 2);
    expect(report.postPromotion).toMatchObject({ sentEdges: 2, receivedEdges: 0, allReceivedMs: null });
    expect(report.closingControl).toEqual((await readLayout([], early, 2)).closingControl);
    expect(report.closingControl).toMatchObject({ receivedEdges: 2, allReceivedAfterFirstReleaseMs: 2 });
    const repeats = await readLayout(timings, [...firstSide.slice(-1), ...early, ...secondSide.slice(-1)], 2);
    expect(repeats.closingControl).toEqual(report.closingControl);
    expect(repeats.postPromotion).toMatchObject({ receivedEdges: 2, allReceivedMs: 22 });
});

it('measures a verified pre-opening RTT promotion without counting initial attachment or mere RTT coincidence', async () => {
    const lines = [
        ...transition(firstAgent, { acceptedAt: 8, firstLayout: promoted }),
        ...transition(secondAgent, { acceptedAt: 9, firstLayout: promoted })
    ];
    const handler = { ...rtt, atEpochMs: 5 };
    const work = { ...acceptedWork, atEpochMs: 6 };
    const before = { ...promotion, atEpochMs: 7 };
    expect(await measure(lines, [initial, handler, work, before])).toMatchObject({
        phase: 'before-opening',
        allAcceptedMs: 2,
        allReadyMs: 2,
        observedReadyUntilClosingMs: 42,
        allReceivedMs: 46
    });
    const waiting = { acceptedLayoutIdentity: promoted, desiredPeerIds: ['private-b'], state: 'connecting', readyPeerIds: [] };
    const snapshot = (readyPeerIds: string[]) =>
        fast.observed(11, 'realtime.send_completed', {
            status: 'sent',
            roomRef,
            selection: { room: { ...waiting, state: 'open', readyPeerIds } }
        });
    const origin = [initial, handler, work, before];
    const pending = [...lines.slice(0, 2), ...lines.slice(4), fast.observed(8, 'formation.changed', { roomRef, room: waiting })];
    const completed = [...pending, snapshot(['private-b'])];
    expect(await measure(completed, origin)).toMatchObject({ formationReadyAgents: 1, readyAgents: 2, allReadyMs: 4 });
    expect(await measure([...pending, snapshot(['foreign'])], origin)).toMatchObject({ allReadyMs: null });
    expect(await measure([...completed, fast.observed(15, 'formation.changed', { roomRef, room: waiting })], origin))
        .toMatchObject({ allReadyMs: null });
    const tie = fast.observed(11, 'formation.changed', { roomRef, room: waiting });
    expect(await measure([...completed, tie], origin)).toMatchObject({ readyAgents: 1, allReadyMs: null });
    const attachment = { ...work, details: { ...work.details, workKind: 'group-revision', planChange: 'attach', reshapeReason: undefined } };
    for (const rows of [[handler, before], [attachment, handler, before], [work, before], [handler, work, before, before]]) {
        expect(await measure(lines, rows)).toBeNull();
    }
});

it('requires later evidence to resolve simultaneous conflicting observations regardless of journal order', async () => {
    const room = { acceptedLayoutIdentity: promoted, desiredPeerIds: ['private-b'], readyPeerIds: ['private-b'], state: 'open' };
    const observed = fast.observed(40, 'formation.changed', { roomRef, room });
    const stale = fast.observed(40, 'formation.changed', { roomRef, room: { ...room, acceptedLayoutIdentity: opening } });
    const later = fast.observed(43, 'formation.changed', { roomRef, room });
    for (const tie of [[observed, stale], [stale, observed]]) {
        const lines = [...firstSide, ...secondSide, ...tie];
        expect(await measure(lines)).toMatchObject({ allAcceptedMs: null, allReadyMs: null, readyAgents: 1 });
        expect(await measure([...lines, later])).toMatchObject({ allAcceptedMs: 12, allReadyMs: 12, readyAgents: 2 });
    }
});

it('requires an ordered clean close after cleanup for each agent and distinguishes uncoordinated teardown', async () => {
    const data = { status: 'closed', connection: 'convergenceRtc', cleanupErrors: [], disconnected: true };
    const release = fast.release(4, 'outcomes-collected');
    const started = fast.observed(5, 'cleanup.started');
    const closed = fast.observed(6, 'closed', data);
    async function report(lines: string[]) {
        return computeRtcTeardownReport({ lines, apiTimings: [], runId: 'run', expectedAgents: 1 });
    }
    expect(await report([release, started, closed])).toMatchObject({ closedAgents: 1, outcomesBeforeCloseAgents: 1 });
    expect(await report([started, release, closed])).toMatchObject({ closedAgents: 1, outcomesBeforeCloseAgents: 0 });
    expect(await report([started, closed])).toMatchObject({ closedAgents: 1, outcomesBeforeCloseAgents: 0 });
    for (
        const rows of [
            [closed, started],
            [started, slow.observed(6, 'closed', data)],
            [started, fast.observed(3, 'closed', data)],
            [started, fast.observed(6, 'closed', { ...data, cleanupErrors: [{}] })],
            [started, fast.observed(6, 'closed', { ...data, connection: 'other' })],
            [started, fast.observed(6, 'closed', { ...data, disconnected: false })]
        ]
    ) {
        expect(await report([release, ...rows])).toMatchObject({ closedAgents: 0, outcomesBeforeCloseAgents: 0 });
    }
});

function checkpoint(side: typeof firstAgent, firstLayout = opening) {
    const { agent, peer } = side;
    const lines = transition(side, { acceptedAt: 34, firstLayout });
    const ready = { acceptedLayoutIdentity: firstLayout, state: 'open', desiredPeerIds: [peer], readyPeerIds: [peer] };
    lines[2] = agent.observed(11, 'realtime.send_completed', {
        status: 'sent',
        roomRef,
        selection: { source: 'room-ready', room: ready },
        peerIds: [peer],
        results: [{ peerId: peer, result: { status: 'sent' } }]
    });
    return [
        ...lines,
        agent.event(12, 'rallar.browser.realtime.message', {
            roomRef,
            remotePeerId: peer,
            data: { ...closing, topic: 'black-box.convergence.opening' }
        }),
        agent.release(54, 'outcomes-collected'),
        agent.observed(55, 'cleanup.started'),
        agent.observed(56, 'closed', { status: 'closed', connection: 'convergenceRtc', disconnected: true, cleanupErrors: [] })
    ];
}

it('qualifies both directed checkpoints independently of strict layout identity and promotion sampling', async () => {
    const lines = [...checkpoint(firstAgent), ...checkpoint(secondAgent)];
    const input = { lines, runId: 'run', expectedAgents: 2, apiTimings: [JSON.stringify(initial), JSON.stringify(promotion)] };
    expect(await computeRtcTeardownReport(input)).toMatchObject({
        checkpointConvergence: 'converged',
        layout: { changedLayoutAgents: 2, openingControl: { receivedEdges: 2, allReceivedAfterFirstReleaseMs: 2 } }
    });
    expect((await computeRtcTeardownReport({ ...input, apiTimings: [] })).checkpointConvergence).toBe('ready-at-send');
    const same = [...checkpoint(firstAgent, promoted), ...checkpoint(secondAgent, promoted)];
    expect((await computeRtcTeardownReport({ ...input, lines: same, apiTimings: [] })).checkpointConvergence).toBe('unchanged');
});

it('rejects missing, cross-round, wrong-sender and late evidence even with all closing sends', async () => {
    const first = checkpoint(firstAgent);
    const other = checkpoint(secondAgent);
    for (
        const lines of [
            first.slice(0, -1),
            first.filter((line) => !line.includes('convergence.closing')),
            first.map((line) => line.replace('opening-layout-1', 'opening-layout-2')),
            first.map((line) => line.replace('"remotePeerId":"private-b"', '"remotePeerId":"foreign"')),
            first.map((line) => line.replace('"atEpochMs":12', '"atEpochMs":52')),
            first.map((line) => line.replace('"atEpochMs":54', '"atEpochMs":52')),
            [...first, '{']
        ]
    ) {
        const report = await computeRtcTeardownReport({ lines: [...lines, ...other], runId: 'run', expectedAgents: 2, apiTimings: [] });
        expect(report.checkpointConvergence).toBe('incomplete');
    }
});

it('does not credit an agent with outbound success but no reciprocal peer', async () => {
    const third = { agent: agent('third'), peer: firstAgent.session, session: 'third-session' };
    const lines = [
        ...checkpoint(firstAgent),
        ...checkpoint(secondAgent),
        ...checkpoint(third),
        fast.event(12, 'rallar.browser.realtime.message', {
            roomRef,
            remotePeerId: third.session,
            data: { ...closing, topic: 'black-box.convergence.opening' }
        }),
        fast.event(53, 'rallar.browser.realtime.message', { roomRef, remotePeerId: third.session, data: closing })
    ];
    const report = await computeRtcTeardownReport({ lines, runId: 'run', expectedAgents: 3, apiTimings: [] });
    expect(report.checkpointConvergence).toBe('incomplete');
});

it('rejects disconnected reciprocal pairs despite full delivery at both checkpoints', async () => {
    const lines = [
        firstAgent,
        secondAgent,
        { agent: agent('third'), session: 'third-session', peer: 'fourth-session' },
        { agent: agent('fourth'), session: 'fourth-session', peer: 'third-session' }
    ].flatMap((side) => checkpoint(side, promoted));
    const report = await computeRtcTeardownReport({ lines, runId: 'run', expectedAgents: 4, apiTimings: [] });
    expect(report.checkpointConvergence).toBe('incomplete');
    for (const control of [report.layout.openingControl, report.layout.closingControl]) {
        expect(control).toMatchObject({ receivedEdges: 4, reciprocal: true, connected: false });
    }
});
