import { expect, it } from 'vitest';

import {
    computeLayoutAgreement,
    computeSendLayouts
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';

const previous = { groupRevision: 35, presenceRevision: 7, version: 7, state: 'active' } as const;
const current = { ...previous, groupRevision: 37, version: 8 };
const expected = ['a', 'b', 'c'];
const ready = expected.map((agentId) => {
    const peers = expected.filter((peer) => peer !== agentId);
    return { agentId, state: 'open', acceptedLayoutIdentity: current, desiredPeerIds: peers, readyPeerIds: peers.toReversed() };
});

it('holds a full ready roster across the observed layout transition until the identities agree', () => {
    const late = { ...ready[0], acceptedLayoutIdentity: previous, desiredPeerIds: ['b'], readyPeerIds: ['b'] };
    expect(computeLayoutAgreement(expected, [late, ...ready.slice(1)]).status).toBe('diverged');
    expect(computeLayoutAgreement(expected, ready)).toEqual({ status: 'ready', identity: current });
    expect(computeLayoutAgreement(expected, [{ ...late, acceptedLayoutIdentity: current }, ...ready.slice(1)]).status).toBe('diverged');
});

it('does not count duplicate, missing, absent or unready participants', () => {
    const invalid = [
        ready.slice(1),
        [{ ...ready[0], state: 'halted' }, ...ready.slice(1)],
        [ready[0], ready[0], ready[2]],
        [{ ...ready[0], readyPeerIds: ['b'] }, ...ready.slice(1)],
        [{ ...ready[0], readyPeerIds: ['b', 'b'] }, ...ready.slice(1)],
        [{ ...ready[0], acceptedLayoutIdentity: undefined }, ...ready.slice(1)]
    ];
    for (const rows of invalid) {
        expect(computeLayoutAgreement(expected, rows).status).toBe('incomplete');
    }
});

it('rejects two reciprocal but disconnected components on one identity', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const rows = ids.map((agentId, index) => {
        const peers = [ids[index ^ 1]];
        return { agentId, state: 'open', acceptedLayoutIdentity: current, desiredPeerIds: peers, readyPeerIds: peers };
    });
    expect(computeLayoutAgreement(ids, rows).status).toBe('diverged');
});

it('compares the complete tuple and rejects a removed layout even when the version matches', () => {
    expect(computeSendLayouts([current, { ...current, groupRevision: 38 }]).status).toBe('skew');
    expect(computeSendLayouts([current, { ...current, presenceRevision: 8 }]).status).toBe('skew');
    expect(computeSendLayouts([current, null, { ...current, state: 'removed' }])).toEqual({
        status: 'incomplete',
        groups: [{ identity: current, agents: 1 }],
        missing: 2
    });
});
