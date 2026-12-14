import { expect, it } from 'vitest';

import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { decodeCloudflareCollection } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-cloudflare-collection.ts';

const runId = 'mixed-10-1';
const fleet = computeMixedFleet('5', '5');
if (!fleet) {
    throw new Error('Missing mixed fleet');
}
const roster = fleet.roster;
const observations = [
    { agentId: 'cloudflare-06', route: 'direct', iceRttMs: 0 },
    { agentId: 'cloudflare-07', route: 'unknown' }
];
const cloudflareReads = [
    { observer: 6, status: 'success', samples: 1 },
    { observer: 7, status: 'invalid', samples: 1 },
    { observer: 8, status: 'empty', samples: 0 },
    { observer: 9, status: 'failed', samples: 0 },
    { observer: 10, status: 'interrupted', samples: 0 }
];
const artifact = { runId, observations, cloudflareReads };

it('keeps the outcome of each read independent of retained samples without emitting raw records', () => {
    expect(decodeCloudflareCollection(runId, roster, artifact).right).toEqual({
        cloudflareReads,
        cloudflareCollectionComplete: false
    });
});

it.each([
    { runId: 'other' },
    { observations: [{ ...observations[0], agentId: 'github-01' }, observations[1]] },
    { observations: [{ ...observations[0], iceRttMs: -1 }, observations[1]] },
    { observations: [{ ...observations[0], address: 'private' }, observations[1]] },
    { cloudflareCollectionComplete: true },
    { cloudflareReads: cloudflareReads.slice(1) },
    { cloudflareReads: [cloudflareReads[1], ...cloudflareReads.slice(1)] },
    { cloudflareReads: [...cloudflareReads].reverse() }
])('rejects unrelated, extra, malformed or unbound evidence %j', (patch) => {
    expect(decodeCloudflareCollection(runId, roster, { ...artifact, ...patch }).right).toBeUndefined();
});

it.each(
    [
        [0, { status: 'failed' }],
        [0, { status: 'interrupted' }],
        [0, { status: 'empty' }],
        [0, { samples: 123 }],
        [0, { sessionId: 'private' }],
        [1, { status: 'private' }],
        [2, { status: 'interrupted' }],
        [2, { status: 'success' }]
    ] as const
)('rejects inconsistent Cloudflare observer %i with %j', (index, changes) => {
    const reads = cloudflareReads.map((read, i) => i === index ? { ...read, ...changes } : read);
    expect(decodeCloudflareCollection(runId, roster, { ...artifact, cloudflareReads: reads }).right).toBeUndefined();
});
