import { expect, it } from 'vitest';

import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedQualification } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import { computeFleetDiagnosis } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/compute-fleet-diagnosis.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

import { createQualifiedAgent } from './qualification/qualified-agent-fixture.ts';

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
const agents = [...fleet.roster.github, ...fleet.roster.cloudflare].map((agentId) => createQualifiedAgent(agentId, 2));
const receipts = {
    ...ice,
    passed: true,
    planned: 10,
    ready: 10,
    reachableAgents: 10,
    oneWayTargets: [],
    invalidParticipants: 0,
    unresolvedTargets: 0,
    unavailableAgents: [],
    commandOnly: [],
    agents,
    roomEntries: { agents: 10, agentsWithJoin: 10, joins: 10, answered503: 0, askedAgain: 0, longestJoinMs: 900, returns: 0, noted: [] },
    delivery: {
        githubToGithub: delivered(2),
        cloudflareToCloudflare: delivered(2),
        githubToCloudflare: delivered(8),
        cloudflareToGithub: delivered(8)
    }
};
const diagnosis = computeFleetDiagnosis(agents);

it('withholds qualification when send-time layout evidence is missing despite full delivery', () => {
    expect(
        computeMixedQualification({
            ...evidence,
            receipts: decodeJsonValue({
                ...receipts,
                agents: agents.map((agent) => ({ ...agent, selection: { status: 'missing', omissions: agent.selection.omissions } }))
            })
        })
    ).toMatchObject({ stopReason: 'delivery', delivery: { passed: false, sent: 20, received: 20 } });
});

it('rejects an explicit send even if its chosen subset was ready', () => {
    const explicit = structuredClone(agents);
    Object.assign(explicit[0].selection.room, { source: 'explicit' });
    const report = decodeJsonValue({ ...receipts, agents: explicit });
    expect(computeMixedQualification({ ...evidence, receipts: report })).toMatchObject({
        stopReason: 'delivery',
        delivery: { passed: false, sent: 20, received: 20 }
    });
});

it('requires full readiness even when every selected neighbor received a copy', () => {
    const partial = structuredClone(agents);
    Object.assign(partial[0].selection.room, { state: 'degraded', desiredPeers: 3, readiness: 'partially-ready' });
    const report = decodeJsonValue({ ...receipts, agents: partial });
    expect(computeMixedQualification({ ...evidence, receipts: report })).toMatchObject({
        stopReason: 'delivery',
        delivery: { passed: false, sent: 20, received: 20 }
    });
});

it('rejects a fully delivered graph spanning two active layouts with the same roster', () => {
    const skewed = structuredClone(agents);
    skewed[0].selection.room.acceptedLayoutIdentity = { groupRevision: 35, presenceRevision: 7, version: 7, state: 'active' };
    const report = { ...receipts, agents: skewed, diagnosis: computeFleetDiagnosis(skewed) };
    expect(computeMixedQualification({ ...evidence, receipts: decodeJsonValue(report) })).toMatchObject({
        stopReason: 'delivery',
        delivery: { passed: false, sent: 20, received: 20, sendLayouts: { status: 'skew' } }
    });
    expect(computeMixedQualification({ ...evidence, receipts: decodeJsonValue({ ...report, diagnosis }) }).stopReason).toBe('evidence');
});

function qualifyEntries(answers503: readonly number[], changes: object = {}) {
    const noted = answers503.map((answered503, index) => ({
        agentId: fleet!.roster.github[index],
        joins: 1,
        answered503,
        askedAgain: answered503,
        longestJoinMs: 41_000,
        returns: 0
    }));
    const answered503 = answers503.reduce((total, count) => total + count, 0);
    const roomEntries = { ...receipts.roomEntries, answered503, askedAgain: answered503, noted, ...changes };
    return { roomEntries, result: computeMixedQualification({ ...evidence, receipts: decodeJsonValue({ ...receipts, roomEntries }) }) };
}

it('states how the browsers got into the room, and names each that was answered 503 or came back', () => {
    const { roomEntries, result } = qualifyEntries([1, 1]);
    expect(result).toMatchObject({ stopReason: undefined, roomEntries });
});

it.each([
    ['more than one browser in five was answered 503', qualifyEntries([1, 1, 1])],
    ['one browser was answered 503 twice', qualifyEntries([2])],
    ['a browser states no join', qualifyEntries([], { agentsWithJoin: 9 })],
    ['the joins cannot be read', qualifyEntries([], { noted: [{ agentId: 'github-01' }] })]
])('stops before the next size when %s, though every message arrived', (_, { result }) => {
    expect(result).toMatchObject({ stopReason: 'joins', delivery: { passed: true } });
});

it('allows a reciprocal ten-agent cycle with a common accepted layout', () => {
    for (const report of [receipts, { ...receipts, diagnosis }]) {
        expect(computeMixedQualification({ ...evidence, receipts: decodeJsonValue(report) })).toMatchObject({
            stopReason: undefined,
            measured: 10,
            delivery: { passed: true, sent: 20, received: 20 }
        });
    }
});

it.each([
    { reachableAgents: undefined, oneWayTargets: undefined },
    { reachableAgents: 1, oneWayTargets: [] },
    { reachableAgents: 10, oneWayTargets: [{ sender: 'github-01', receiver: 'cloudflare-06' }] },
    { reachableAgents: 10, oneWayTargets: undefined },
    { oneWayTargets: [], reachableAgents: undefined },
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
        return createQualifiedAgent(agent.agentId, targets);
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

it('limits each provider independently and computes the resource envelope', () => {
    for (const count of ['', '0', '-1', '6', '1.5', '02', 'NaN']) {
        expect(computeMixedFleet(count, '1')).toBeUndefined();
        expect(computeMixedFleet('1', count)).toBeUndefined();
    }
    const plan = computeMixedFleet('5', '5');
    expect(plan?.roster.github).toHaveLength(5);
    expect(plan?.roster.cloudflare).toHaveLength(5);
    expect(plan?.budget).toMatchObject({ cloudflarePeak: 5, maxDirectedMessages: 90, jobMinutes: 15 });
});

it.each([
    ['6', '6'],
    ['15', '5'],
    ['14', '16'],
    ['5', '15'],
    ['16', '16'],
    ['015', '15'],
    ['25', '15'],
    ['25', '50'],
    ['50', '15'],
    ['50', '24'],
    ['49', '25'],
    ['51', '51'],
    ['050', '050']
])('rejects unsupported or unbalanced %s+%s cohorts', (local, remote) => {
    expect(computeMixedFleet(local, remote)).toBeUndefined();
});

it.each([
    { size: '15', last: 'github-15', firstRemote: 'cloudflare-16', lastRemote: 'cloudflare-30', minutes: 225, sends: 870 },
    { size: '25', last: 'github-25', firstRemote: 'cloudflare-26', lastRemote: 'cloudflare-50', minutes: 375, sends: 2450 },
    { size: '50', last: 'github-50', firstRemote: 'cloudflare-51', lastRemote: 'cloudflare-100', minutes: 750, sends: 9900 }
])('budgets $size per provider with unique identities across all jobs', ({ size, last, firstRemote, lastRemote, minutes, sends }) => {
    const fleet = computeMixedFleet(size, size);
    if (!fleet) {
        throw new Error('Expected a supported size');
    }
    expect(fleet.budget).toEqual({
        jobMinutes: 15,
        cloudflarePeak: Number(size),
        cloudflareMinutes: minutes,
        browserMinutes: 2 * minutes,
        maxDirectedMessages: sends
    });
    expect(fleet.roster.github.at(-1)).toBe(last);
    expect(fleet.roster.cloudflare[0]).toBe(firstRemote);
    expect(fleet.roster.cloudflare.at(-1)).toBe(lastRemote);
    expect(new Set([...fleet.roster.github, ...fleet.roster.cloudflare]).size).toBe(2 * Number(size));
});
