import { expect, it } from 'vitest';

import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedQualification } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import { computeFleetDiagnosis } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/compute-fleet-diagnosis.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

const runId = 'mixed-10-1';
const fleet = computeMixedFleet('5', '5');
if (!fleet) {
    throw new Error('Invalid qualification fixture');
}
const sample = (agentId: string) => ({ agentId, route: 'TURN' as const, iceRttMs: 10 });
const ice = computeFleetIceReport(runId, fleet.roster, fleet.roster.github.map(sample));
const evidence = {
    runId,
    fleet,
    outcome: { runId, github: 5, cloudflare: 5, cloudflareOwner: 'cli', stage: 'complete', controllerSucceeded: true, cleanup: true, throttled: false },
    ice: decodeJsonValue(ice),
    cloudflare: fleet.roster.cloudflare.map(sample)
};
const delivered = (count: number) => ({ planned: count, sent: count, received: count, missing: 0, duplicates: 0 });
const agents = [...fleet.roster.github, ...fleet.roster.cloudflare].map((agentId) => ({
    agentId,
    targets: 2,
    noPeers: false,
    withoutResult: 0,
    notSent: 0,
    sentWithoutReceipt: 0,
    formation: { status: 'unknown' as const },
    selectedResults: 2,
    selection: {
        status: 'missing' as const,
        room: undefined,
        omissions: { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 }
    }
}));
const receipts = {
    ...ice,
    passed: true,
    planned: 10,
    ready: 10,
    invalidParticipants: 0,
    unresolvedTargets: 0,
    unavailableAgents: [],
    commandOnly: [],
    agents,
    delivery: {
        githubToGithub: delivered(2),
        cloudflareToCloudflare: delivered(2),
        githubToCloudflare: delivered(8),
        cloudflareToGithub: delivered(8)
    }
};
const diagnosis = computeFleetDiagnosis(agents);

it('allows a reciprocal ten-agent cycle with complete graph evidence or retained reports without it', () => {
    for (const report of [receipts, { ...receipts, diagnosis }, { ...receipts, diagnosis, reachableAgents: 10, oneWayTargets: [] }]) {
        expect(computeMixedQualification({ ...evidence, receipts: decodeJsonValue(report) })).toMatchObject({
            stopReason: undefined,
            measured: 10,
            delivery: { passed: true, sent: 20, received: 20 }
        });
    }
});

it.each([
    { reachableAgents: 1, oneWayTargets: [] },
    { reachableAgents: 10, oneWayTargets: [{ sender: 'github-01', receiver: 'cloudflare-06' }] },
    { reachableAgents: 10 },
    { oneWayTargets: [] },
    { reachableAgents: '10', oneWayTargets: [] },
    { reachableAgents: 10, oneWayTargets: { length: 0 } },
    { reachableAgents: null, oneWayTargets: null }
])('rejects inconsistent graph evidence %j without erasing successful send and receipt counts', (graph) => {
    const report = decodeJsonValue({ ...receipts, ...graph });
    expect(computeMixedQualification({ ...evidence, receipts: report })).toMatchObject({
        stopReason: 'delivery',
        delivery: { passed: false, sent: 20, received: 20 }
    });
});

it.each(
    [
        ['incomplete collection', { incomplete: true }],
        ['a collection failure', { collectionFailure: { step: 'events' } }],
        ['inflated target counts', { diagnosis: { ...diagnosis, targets: 21 } }],
        ['missing results', { diagnosis: { ...diagnosis, selectedResults: 19 } }]
    ] as const
)('stops on %s while retaining measured ICE', (_, conflict) => {
    const report = decodeJsonValue({ ...receipts, ...conflict });
    expect(computeMixedQualification({ ...evidence, receipts: report })).toMatchObject({ stopReason: 'evidence', measured: 10 });
});

it.each([
    {
        reason: 'eight peers cannot reciprocate the two hubs’ ten remaining sends',
        degrees: [6, 1, 1, 1, 1, 6, 1, 1, 1, 1],
        local: 2,
        remote: 2,
        cross: 8,
        sent: 20
    },
    {
        reason: 'both hubs require both cross-provider edges',
        degrees: [6, 2, 2, 1, 1, 6, 2, 2, 1, 1],
        local: 10,
        remote: 10,
        cross: 2,
        sent: 24
    },
    {
        reason: 'the two highest degrees exceed the remaining peers’ capacity',
        degrees: [9, 1, 1, 1, 1, 5, 3, 3, 3, 1],
        local: 8,
        remote: 10,
        cross: 5,
        sent: 28
    }
])('rejects full delivery when $reason', ({ degrees, local, remote, cross, sent }) => {
    const impossible = agents.map((agent, index) => {
        const targets = degrees[index];
        return { ...agent, targets, selectedResults: targets };
    });
    const delivery = {
        githubToGithub: delivered(local),
        cloudflareToCloudflare: delivered(remote),
        githubToCloudflare: delivered(cross),
        cloudflareToGithub: delivered(cross)
    };
    const report = decodeJsonValue({ ...receipts, agents: impossible, diagnosis: computeFleetDiagnosis(impossible), delivery });
    expect(computeMixedQualification({ ...evidence, receipts: report })).toMatchObject({
        stopReason: 'delivery',
        delivery: { passed: false, sent, received: sent }
    });
});
