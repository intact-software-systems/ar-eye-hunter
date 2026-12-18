import { expect, it } from 'vitest';

import {
    computeConvergence,
    ConvergenceTimeline,
    type EnduranceObservation
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/endurance/compute-convergence.ts';

const identity = { groupRevision: 5, presenceRevision: 10, version: 3, state: 'active' } as const;

function ring(size: number): EnduranceObservation[] {
    return Array.from({ length: size }, (_, index) => {
        const peers = [(index + size - 1) % size, (index + 1) % size].map((n) => 'secret-' + n);
        return {
            agentId: 'agent-' + index,
            sessionId: 'secret-' + index,
            state: 'open',
            connected: true,
            visible: true,
            desiredPeerIds: peers,
            readyPeerIds: peers,
            acceptedLayoutIdentity: identity
        };
    });
}

const agents = ring(4);
const roster = agents.map((row) => row.agentId);

it('recognizes a reciprocal hundred-agent ring and publishes only roster labels', () => {
    const rows = ring(100);
    const result = computeConvergence(rows.map((row) => row.agentId), rows);
    expect(result).toMatchObject({ ready: true, connected: 100, desiredLinks: 200, readyLinks: 200 });
    expect(result.targets.get('agent-0')).toEqual(['agent-99', 'agent-1']);
    expect(JSON.stringify(result)).not.toContain('secret');
});

it('distinguishes missing observers, no desired peer and stalled transport from layout agreement', () => {
    const [first, second, ...others] = agents;
    const partial = computeConvergence(roster, [
        { ...first, desiredPeerIds: [], readyPeerIds: [], state: 'idle' },
        { ...second, readyPeerIds: [] },
        ...others
    ]);
    expect(partial).toMatchObject({
        membershipComplete: true,
        layoutAgreed: true,
        noDesired: 1,
        stalled: 1,
        ready: false
    });
    expect(partial.targets.size).toBe(0);
    expect(computeConvergence(roster, others)).toMatchObject({ missing: 2, membershipComplete: false });
});

it('refuses duplicate identities, skew, disconnected islands, hidden pages and stale peers', () => {
    const [first, ...rest] = agents;
    for (
        const changed of [
            { visible: false },
            { connected: false },
            { agentId: rest[0].agentId },
            { sessionId: rest[0].sessionId },
            { acceptedLayoutIdentity: { ...identity, version: 4 } },
            { readyPeerIds: ['secret-1', 'secret-1'] },
            { desiredPeerIds: ['stale'], readyPeerIds: ['stale'] }
        ]
    ) {
        expect(computeConvergence(roster, [{ ...first, ...changed }, ...rest]).ready).toBe(false);
    }
    const islands = agents.map((row, index) => {
        const peers = [agents[index ^ 1].sessionId];
        return { ...row, desiredPeerIds: peers, readyPeerIds: peers };
    });
    expect(computeConvergence(roster, islands).ready).toBe(false);
    expect(computeConvergence([], []).ready).toBe(false);
});

it('observes indefinitely, separating first delivery, stable periods, loss and verified recovery', () => {
    const timeline = new ConvergenceTimeline(5000);
    const ready = computeConvergence(roster, agents);
    const absent = computeConvergence(roster, []);
    expect(timeline.observe(0, absent, true).firstDeliveryMs).toBeNull();
    expect(timeline.observe(95000, ready, undefined).stable).toBe(false);
    timeline.observe(96000, ready, true);
    expect(timeline.observe(101000, computeConvergence(roster, [...agents].reverse()), true)).toMatchObject({
        firstReadyMs: 95000,
        firstDeliveryMs: 96000,
        firstStableMs: 101000,
        stable: true,
        stableForMs: 5000
    });
    expect(timeline.observe(102000, ready, false)).toMatchObject({ stable: false, losses: 1, stableForMs: 0 });
    timeline.observe(103000, absent, undefined);
    expect(timeline.observe(110000, ready, undefined).recoveries).toBe(0);
    expect(timeline.observe(111000, ready, true)).toMatchObject({ recoveries: 1, losses: 1, stable: false });
    expect(timeline.observe(116000, ready, true)).toMatchObject({ stable: true, firstStableMs: 101000 });
});

it('does not carry a verified delivery across revisions, changed links or replaced browser sessions', () => {
    const replacement: EnduranceObservation[] = [];
    const mesh: EnduranceObservation[] = [];
    for (const row of agents) {
        const peers = agents.filter((peer) => peer !== row).map((peer) => peer.sessionId);
        mesh.push({ ...row, desiredPeerIds: peers, readyPeerIds: peers });
        const replacedPeers = row.desiredPeerIds.map((id) => id + 'x');
        replacement.push({
            ...row,
            sessionId: row.sessionId + 'x',
            desiredPeerIds: replacedPeers,
            readyPeerIds: replacedPeers
        });
    }
    for (
        const changed of [
            replacement,
            mesh,
            agents.map((row) => ({ ...row, acceptedLayoutIdentity: { ...identity, presenceRevision: 12 } }))
        ]
    ) {
        const timeline = new ConvergenceTimeline(5000);
        timeline.observe(0, computeConvergence(roster, agents), true);
        const next = computeConvergence(roster, changed);
        expect(next.ready).toBe(true);
        expect(timeline.observe(6000, next, undefined)).toMatchObject({ stable: false, losses: 0, topologyChanges: 1 });
        expect(timeline.observe(8000, next, true)).toMatchObject({ stableForMs: 0, recoveries: 0, topologyChanges: 1 });
    }
});

it('advances stability only on confirmed delivery and preserves verified time between probes', () => {
    const timeline = new ConvergenceTimeline(30000);
    const ready = computeConvergence(roster, agents);
    timeline.observe(0, ready, true);
    timeline.observe(29999, ready, true);
    expect(timeline.observe(30001, ready, undefined)).toMatchObject({
        stable: false,
        stableForMs: 29999,
        firstStableMs: null
    });
    expect(timeline.observe(32000, ready, false)).toMatchObject({ losses: 1, firstStableMs: null });
    timeline.observe(35000, ready, true);
    timeline.observe(65000, ready, true);
    expect(timeline.observe(68000, ready, undefined)).toMatchObject({
        stable: true,
        stableForMs: 30000,
        firstStableMs: 65000
    });
});

it('counts interrupted verification during a layout change exactly once', () => {
    const next = computeConvergence(
        roster,
        agents.map((row) => ({
            ...row,
            acceptedLayoutIdentity: { ...identity, version: 4 }
        }))
    );
    const absent = computeConvergence(roster, []);
    for (const interruption of [absent, next]) {
        const timeline = new ConvergenceTimeline(5000);
        timeline.observe(0, computeConvergence(roster, agents), true);
        timeline.observe(1000, next, undefined);
        const delivery = interruption.ready ? false : undefined;
        timeline.observe(2000, interruption, delivery);
        expect(timeline.observe(3000, interruption, delivery)).toMatchObject({
            topologyChanges: 1,
            losses: 1,
            recoveries: 0
        });
        expect(timeline.observe(4000, next, true)).toMatchObject({
            topologyChanges: 1,
            losses: 1,
            recoveries: 1,
            stableForMs: 0
        });
    }
});
