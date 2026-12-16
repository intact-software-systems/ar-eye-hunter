import { expect, it } from 'vitest';

import { computeRtcTeardownReport } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-teardown-report.ts';

function agent(agentId: string) {
    function event(atEpochMs: number, topic: string, payload: object) {
        return JSON.stringify({
            agentId,
            atEpochMs,
            status: 'event',
            value: { topic, connection: 'convergenceRtc', payload }
        });
    }
    return {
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
    const report = await computeRtcTeardownReport({ lines, runId: 'run', expectedAgents: 2 });
    expect(report).toMatchObject({
        observedAgents: 2,
        cleanupAgents: 2,
        closingLayoutAgents: 2,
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
    expect(await computeRtcTeardownReport({ lines, runId: 'run', expectedAgents: 2 })).toMatchObject({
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
    expect(await computeRtcTeardownReport({ lines, runId: 'run', expectedAgents: 2 })).toMatchObject({
        firstCleanupAfterLastClosingLayoutMs: null,
        missingClosingLayoutAgents: 2,
        openingSendAgents: 0,
        cleanupBeforeOutcomeReleaseAgents: 1,
        malformedRows: 2
    });
});
