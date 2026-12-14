import { spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import type { JsonComparisonObject } from '@shared-test/json-compare/compare-json-values.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeIceSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import type { FleetEvidence } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-participants.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { readFleetEvents } from '../../../../../scripts/hosted-rallar/mixed-rtc/read-fleet-events.ts';
import { createBrowserRallarRequiredMethodsTestDouble } from '../../browser-rallar-required-methods-test-double.ts';

interface TrialStart extends JsonComparisonObject {
    ok: boolean;
    fullResult: {
        commandId: string;
        ok: boolean;
        value: {
            results: [
                { ok: boolean; commandId: string; value: JsonComparisonObject; },
                {
                    ok: boolean;
                    commandId: string;
                    value: {
                        roomId: string;
                        actor: string;
                        status: string;
                        peerIds: string[];
                        results: { peerId: string; result: { status: string; }; }[];
                    };
                }
            ];
        };
    };
}

interface TrialReceipt extends JsonComparisonObject {
    readonly agentId: string;
    readonly value: JsonComparisonObject & {
        readonly payload: JsonComparisonObject & { roomId: string; readonly remotePeerId: string; data: JsonComparisonObject & { actor: string; }; };
    };
}

interface Trial extends FleetEvidence {
    readonly rows: TrialStart[];
    events: TrialReceipt[];
}

interface TrialCommand extends JsonComparisonObject {
    readonly commandId: string;
    readonly value: JsonComparisonObject & {
        readonly history: JsonComparisonObject;
        readonly payload: JsonComparisonObject & { readonly value: JsonComparisonObject | undefined; readonly capture: JsonComparisonObject | undefined; };
    };
}

interface PartialTrial extends FleetEvidence {
    readonly commands: readonly TrialCommand[];
    readonly events: readonly JsonComparisonObject[];
}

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

function createTrial(edges = [[1], [0, 2], [1]], local = 2): Trial {
    const plan = computeMixedFleet(String(local), String(edges.length - local));
    if (!plan) {
        throw new Error('Invalid fixture');
    }
    const agents = [...plan.roster.github, ...plan.roster.cloudflare];
    const rows = agents.map((agentId, index) => createTrialStart(agentId, index, edges[index]));
    const events = edges.flatMap((peers, sender) =>
        peers.map((receiver) => ({
            agentId: agents[receiver],
            value: {
                kind: 'message',
                transport: 'realtime',
                connection: 'absenceRtc',
                topic: 'rallar.browser.realtime.message',
                payload: {
                    roomId: 'trial',
                    peerId: 'session-' + receiver,
                    remotePeerId: 'session-' + sender,
                    data: { marker: 'same-room-positive-control', topic: 'black-box.absence.control', actor: 'client-' + sender }
                }
            }
        }))
    );
    return { runId: 'trial', roster: plan.roster, rows, events };
}

function createTrialStart(agentId: string, index: number, peers: readonly number[]): TrialStart {
    const commandId = 'distributed-dist-trial-start-' + agentId + '-rtc-absence-wait-recipe';
    const peerIds = peers.map((peer) => 'session-' + peer);
    const results: TrialStart['fullResult']['value']['results'] = [
        { ok: true, commandId: 'rtc-absence-connect', value: { clientId: 'client-' + index, sessionId: 'session-' + index, roomId: 'trial' } },
        {
            ok: true,
            commandId: 'rtc-absence-send-control',
            value: {
                roomId: 'trial',
                actor: 'client-' + index,
                status: 'sent',
                peerIds,
                results: peerIds.map((peerId) => ({ peerId, result: { status: 'sent' } }))
            }
        }
    ];
    return { agentId, commandId, replayed: false, status: 'SUCCESS', ok: true, fullResult: { commandId, ok: true, value: { results } } };
}

it('checks every targeted neighbor in both directions without assuming a complete mesh', () => {
    const trial = createTrial();
    const report = computeFleetReceipts(trial);
    expect(report).toMatchObject({ passed: true, reachableAgents: 3, oneWayTargets: [] });
    expect(report.delivery.githubToGithub).toEqual({ planned: 2, sent: 2, received: 2, missing: 0, duplicates: 0 });
    expect(report.delivery.githubToCloudflare.received).toBe(1);
    expect(report.delivery.cloudflareToGithub.received).toBe(1);
    expect(JSON.stringify(report)).not.toMatch(/client-|session-/);
});

it('never lets a duplicate mask a missing receipt, a failed send or a different room', () => {
    const trial = createTrial();
    const events = [...trial.events.slice(0, -1), trial.events[2]];
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.passed).toBe(false);
    expect(report.delivery.githubToCloudflare.duplicates).toBe(1);
    expect(report.delivery.cloudflareToGithub.missing).toBe(1);
    expect(computeFleetReceipts({ ...trial, rows: [...trial.rows, trial.rows[0]] }).passed).toBe(false);
    expect(computeFleetReceipts({ ...trial, rows: trial.rows.slice(1) }).passed).toBe(false);
    trial.rows[0].ok = false;
    expect(computeFleetReceipts(trial).passed).toBe(false);
    trial.rows[0].ok = true;
    trial.events[0].value.payload.roomId = 'other';
    expect(computeFleetReceipts(trial).passed).toBe(false);
});

it.each([
    { row: { replayed: true } },
    { event: { replayed: true } },
    { payload: { replayed: true } },
    { row: { workspaceId: 'foreign' } },
    { event: { workspaceId: 'foreign' } },
    { payload: { applicationId: 'foreign' } }
])('excludes a replayed or foreign streamed receipt %j from delivery', ({ row, event, payload }) => {
    const trial = createTrial();
    const receipt = trial.events[2];
    Object.assign(receipt, row);
    Object.assign(receipt.value, event);
    Object.assign(receipt.value.payload, payload);
    expect(computeFleetReceipts(trial)).toMatchObject({
        passed: false,
        delivery: { githubToCloudflare: { received: 0, missing: 1 }, cloudflareToGithub: { received: 1 } }
    });
});

it('rejects disconnected reciprocal pairs even when both provider directions pass', () => {
    const trial = createTrial([[2], [3], [0], [1]]);
    const report = computeFleetReceipts(trial);
    expect(report.delivery.githubToCloudflare.received).toBe(2);
    expect(report.delivery.cloudflareToGithub.received).toBe(2);
    expect(report).toMatchObject({ passed: false, reachableAgents: 2, oneWayTargets: [] });
});

it('identifies one-way targets even when all messages arrive and cross-provider counts balance', () => {
    const trial = createTrial([[2], [3], [1], [0]]);
    const report = computeFleetReceipts({ ...trial, rows: trial.rows.toReversed() });
    expect(report.delivery.githubToCloudflare.received).toBe(2);
    expect(report.delivery.cloudflareToGithub.received).toBe(2);
    expect(report).toMatchObject({ passed: false, reachableAgents: 4 });
    expect(report.oneWayTargets).toEqual([
        { sender: 'github-01', receiver: 'cloudflare-03' },
        { sender: 'github-02', receiver: 'cloudflare-04' },
        { sender: 'cloudflare-03', receiver: 'github-02' },
        { sender: 'cloudflare-04', receiver: 'github-01' }
    ]);
    expect(JSON.stringify(report)).not.toMatch(/client-|session-/);
});

it('traverses known targets from the first available roster agent independently of result order', () => {
    const trial = createTrial([[1], [2], [1], [1]]);
    const report = computeFleetReceipts({ ...trial, rows: trial.rows.slice(1).toReversed() });
    expect(report).toMatchObject({ passed: false, ready: 3, reachableAgents: 2 });
    expect(report.oneWayTargets).toEqual([{ sender: 'cloudflare-04', receiver: 'github-02' }]);
});

it('excludes self targets and lists each one-way pair once on malformed declarations', () => {
    const report = computeFleetReceipts(createTrial([[0, 1, 1], [2], [1]]));
    expect(report.passed).toBe(false);
    expect(report.oneWayTargets).toEqual([{ sender: 'github-01', receiver: 'github-02' }]);
});

it.each(['missing results', 'duplicate send'])('does not infer one-way targets from a reverse declaration with %s', (failure) => {
    const trial = createTrial();
    const commands = trial.rows[1].fullResult.value.results;
    if (failure === 'missing results') {
        Reflect.deleteProperty(commands[1].value, 'results');
    }
    else {
        commands.push(commands[1]);
    }
    expect(computeFleetReceipts(trial)).toMatchObject({ passed: false, oneWayTargets: [] });
});

it('rejects unplanned participants and mismatched senders', () => {
    const trial = createTrial();
    const extra = { ...trial.rows[0], agentId: 'extra', commandId: 'distributed-dist-trial-start-extra-rtc-absence-wait-recipe' };
    expect(computeFleetReceipts({ ...trial, rows: [...trial.rows, extra] }).passed).toBe(false);
    trial.events[0].value.payload.data.actor = 'other';
    expect(computeFleetReceipts(trial).passed).toBe(false);
});

it('allows only a balanced fifteen per provider beyond the smaller cap', () => {
    for (const [local, remote] of [['6', '6'], ['15', '5'], ['14', '16'], ['5', '15'], ['16', '16'], ['015', '15']]) {
        expect(computeMixedFleet(local, remote)).toBeUndefined();
    }
    const fleet = computeMixedFleet('15', '15');
    expect(fleet?.budget).toMatchObject({ cloudflarePeak: 15, cloudflareMinutes: 225, browserMinutes: 450, maxDirectedMessages: 870 });
    expect(fleet?.roster.github.at(-1)).toBe('github-15');
    expect(fleet?.roster.cloudflare[0]).toBe('cloudflare-16');
    expect(fleet?.roster.cloudflare.at(-1)).toBe('cloudflare-30');
});

it('requires all thirty recipe starts and all 58 directed neighbor receipts on a chain', () => {
    const edges = Array.from({ length: 30 }, (_, index) => index === 0 ? [1] : index === 29 ? [28] : [index - 1, index + 1]);
    const trial = createTrial(edges, 15);
    const report = computeFleetReceipts(trial);
    expect(report).toMatchObject({ passed: true, planned: 30, ready: 30 });
    expect(report.delivery.cloudflareToCloudflare.received).toBe(28);
    expect(report.delivery.githubToGithub.received).toBe(28);
    expect(report.delivery.githubToCloudflare.received).toBe(1);
    expect(report.delivery.cloudflareToGithub.received).toBe(1);
    trial.events[1] = trial.events[0];
    expect(computeFleetReceipts(trial).passed).toBe(false);
});

it('summarizes measured ICE samples per route with a median and nearest-rank p95', () => {
    const agentId = 'github-01';
    const relay = Array.from({ length: 20 }, (_, index) => ({ agentId, route: 'TURN' as const, iceRttMs: 20 - index }));
    const summary = computeIceSummary([...relay, { agentId, route: 'TURN', iceRttMs: undefined }, { agentId, route: 'unknown', iceRttMs: undefined }, {
        agentId,
        route: 'direct',
        iceRttMs: 0
    }]);
    expect(summary).toEqual([
        { route: 'direct', samples: 1, measured: 1, medianMs: 0, p95Ms: 0 },
        { route: 'TURN', samples: 21, measured: 20, medianMs: 10.5, p95Ms: 19 },
        { route: 'unknown', samples: 1, measured: 0, medianMs: null, p95Ms: null }
    ]);
    expect(computeIceSummary([])).toEqual([]);
});

it('counts failed send targets while keeping unknown sessions out of the provider matrix', () => {
    const trial = createTrial();
    const send = trial.rows[0].fullResult.value.results[1];
    send.ok = false;
    send.value.status = 'no-peers';
    send.value.results = [];
    trial.events.shift();
    const report = computeFleetReceipts(trial);
    expect(report).toMatchObject({ passed: false, invalidParticipants: 1, unresolvedTargets: 0 });
    expect(report.delivery.githubToGithub).toEqual({ planned: 2, sent: 1, received: 1, missing: 1, duplicates: 0 });
    trial.rows.pop();
    expect(computeFleetReceipts(trial)).toMatchObject({ passed: false, ready: 2, unresolvedTargets: 1, reachableAgents: 2, oneWayTargets: [] });
});

it('separates a changed ready set and omitted send results from unconfirmed delivery', () => {
    const trial = createTrial();
    const [connect, send] = trial.rows[1].fullResult.value.results;
    Object.assign(connect.value, { readiness: { readyPeerIds: ['session-0', 'private-peer'] } });
    send.value.results?.pop();
    trial.events = trial.events.filter((event) => event.value.payload.remotePeerId !== 'session-1');
    const report = computeFleetReceipts(trial);
    expect(report.passed).toBe(false);
    expect(report.agents[1]).toMatchObject({
        agentId: 'github-02',
        targetChanges: { added: 1, removed: 1 },
        targets: 2,
        withoutResult: 1,
        notSent: 0,
        sentWithoutReceipt: 1
    });
    expect(report.agents[0].targetChanges).toBeNull();
    expect(JSON.stringify(report)).not.toMatch(/private-peer|session-|client-/);
});

it('compares exact omitted sets with the latest same-agent desired peers on the payload clock', () => {
    const trial = createTrial();
    const send = trial.rows[1].fullResult.value.results[1].value;
    send.results?.pop();
    const sendStarted = createSendStarted(['session-2', 'session-0']);
    const snapshot = createFormation(95, ['session-0']);
    const events = [
        ...trial.events,
        createFormation(105, ['session-2']),
        { ...createFormation(99, ['session-2']), agentId: 'github-01' },
        createFormation(80, ['session-2']),
        snapshot,
        sendStarted,
        createFormation(94, ['session-2'])
    ];
    const withoutFormation = computeFleetReceipts(trial);
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.agents[1]).toMatchObject({
        withoutResult: 1,
        formation: {
            status: 'observed',
            observationAgeMs: 5,
            desiredPeers: 1,
            readyPeers: 1,
            readiness: 'fully-ready',
            desiredNotReady: 0,
            readyNotDeclared: 0,
            declaredNotReady: 1,
            declaredOutsideDesired: 1,
            withoutResultInDesired: 0,
            withoutResultOutsideDesired: 1,
            omissionsMatchOutsideDesired: true
        }
    });
    expect(report.delivery).toEqual(withoutFormation.delivery);
    expect(report.passed).toBe(withoutFormation.passed);
    expect(JSON.stringify(report)).not.toMatch(/session-|client-/);

    const sameSizeDifferentSet = computeFleetReceipts({
        ...trial,
        events: [...trial.events, createFormation(100, ['session-2']), sendStarted]
    });
    expect(sameSizeDifferentSet.agents[1]).toMatchObject({
        formation: {
            status: 'observed',
            observationAgeMs: 0,
            desiredPeers: 1,
            declaredOutsideDesired: 1,
            withoutResultInDesired: 1,
            withoutResultOutsideDesired: 0,
            omissionsMatchOutsideDesired: false
        }
    });
});

it('compares disjoint ready and declared peers by identity without changing successful delivery', () => {
    const trial = createTrial();
    const baseline = computeFleetReceipts(trial);
    const snapshot = createFormation(1, ['session-0', 'session-2', 'private-a', 'private-b', 'private-c'], {
        readyPeerIds: ['private-a', 'private-b']
    });
    const events = [...trial.events, snapshot, createSendStarted(undefined, {}, { atEpochMs: 60001 })];
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.agents[1]).toMatchObject({
        targets: 2,
        formation: {
            status: 'observed',
            observationAgeMs: 60000,
            readiness: 'partially-ready',
            readyNotDeclared: 2,
            declaredNotReady: 2,
            desiredNotReady: 3,
            declaredOutsideDesired: 0
        }
    });
    expect(report.passed).toBe(true);
    expect(report.delivery).toEqual(baseline.delivery);
    expect(JSON.stringify(report)).not.toMatch(/private-|session-|client-/);
});

it.each([
    { desired: [], readiness: 'empty-desired', desiredNotReady: 0 },
    { desired: ['session-0'], readiness: 'none-ready', desiredNotReady: 1 }
])('distinguishes $readiness on a no-peers send with no declared targets', ({ desired, readiness, desiredNotReady }) => {
    const trial = createTrial([[2], [], [0]]);
    const send = trial.rows[1].fullResult.value.results[1];
    send.ok = false;
    send.value.status = 'no-peers';
    const events = [...trial.events, createFormation(90, desired, { readyPeerIds: [] }), createSendStarted([])];
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.agents[1]).toMatchObject({
        noPeers: true,
        targets: 0,
        formation: { status: 'observed', readiness, desiredNotReady, readyNotDeclared: 0, declaredNotReady: 0 }
    });
    expect(report.passed).toBe(false);
});

it('reports unknown for absent, inconsistent, foreign, malformed or ambiguous observations', () => {
    const trial = createTrial();
    const sendStarted = createSendStarted();
    const snapshot = createFormation(95, ['session-0']);
    const invalidObservations = [
        [snapshot],
        [sendStarted],
        [sendStarted, createFormation(101, ['session-0'])],
        [sendStarted, createFormation(95, ['session-0'], { roomRef: { groupId: 'other' } })],
        [sendStarted, createFormation(95, ['session-0'], { roomRef: { workspaceId: 'foreign' } })],
        [sendStarted, { ...snapshot, agentId: 'github-01' }],
        [sendStarted, createFormation(95, ['session-0', 'session-0'])],
        [sendStarted, createFormation(95, ['session-0', 'session-1'])],
        [sendStarted, createFormation(95, ['session-0']), snapshot],
        [sendStarted, createFormation(95, ['session-2']), snapshot],
        [sendStarted, sendStarted, snapshot],
        [createSendStarted(['session-2']), snapshot],
        [createSendStarted(['session-0', 'session-0']), snapshot],
        [createSendStarted(undefined, { applicationId: 'foreign' }), snapshot],
        [createSendStarted(undefined, { workspaceId: 'foreign' }), snapshot],
        [createSendStarted(undefined, { groupId: 'other' }), snapshot],
        [createSendStarted(undefined, {}, { actor: 'foreign' }), snapshot],
        [createSendStarted(undefined, {}, { atEpochMs: '100' }), snapshot],
        [createSendStarted(undefined, {}, { roomId: 'other' }), snapshot],
        [sendStarted, createFormation(95, ['session-0'], { payload: { workspaceId: 'foreign' } })],
        [sendStarted, createFormation(95, ['session-0'], { payload: { atEpochMs: '95' } })],
        [sendStarted, snapshot, createFormation(96, ['session-0'], { readyPeerIds: ['session-2'] })],
        [sendStarted, snapshot, createFormation(96, ['session-0', 'session-0'])]
    ];
    for (const observations of invalidObservations) {
        const report = computeFleetReceipts({ ...trial, events: [...trial.events, ...observations] });
        expect(report.agents[1].formation).toEqual({ status: 'unknown' });
        expect(report.passed).toBe(true);
    }

    const send = trial.rows[1].fullResult.value.results[1].value;
    Object.assign(send, { workspaceId: 'foreign' });
    const foreign = computeFleetReceipts({ ...trial, events: [...trial.events, sendStarted, snapshot] });
    expect(foreign.agents[1].formation).toEqual({ status: 'unknown' });
    expect(foreign).toMatchObject({ passed: false, invalidParticipants: 1 });
    Object.assign(send, { workspaceId: 'default' });
    const results = send.results;
    if (!results?.[0]) {
        throw new Error('Expected outcome');
    }
    results.push(results[0]);
    const report = computeFleetReceipts({ ...trial, events: [...trial.events, sendStarted, snapshot] });
    expect(report.agents[1]).toMatchObject({ formation: { status: 'unknown' } });
});

it.each([
    { status: 'sent', peerStatus: 'unrecognized', sent: 1 },
    { status: 'unrecognized', peerStatus: 'sent', sent: 2 },
    { status: 'no-peers', peerStatus: 'sent', sent: 2 }
])('keeps formation unknown for final send status $status and peer status $peerStatus', ({ status, peerStatus, sent }) => {
    const trial = createTrial();
    const send = trial.rows[1].fullResult.value.results[1].value;
    const outcome = send.results?.[0];
    if (!outcome) {
        throw new Error('Expected outcome');
    }
    send.status = status;
    outcome.result.status = peerStatus;
    const report = computeFleetReceipts({
        ...trial,
        events: [...trial.events, createSendStarted(), createFormation(95, ['session-0', 'session-2'])]
    });
    expect(report).toMatchObject({
        passed: false,
        invalidParticipants: 1,
        delivery: { githubToGithub: { sent, received: 2 } }
    });
    expect(report.agents[1]).toMatchObject({ formation: { status: 'unknown' }, withoutResult: 0 });
});

it.each([
    { extraTarget: 'session-0', unresolvedTargets: 0, withoutResult: 0 },
    { extraTarget: ' ', unresolvedTargets: 1, withoutResult: 1 }
])('keeps an invalid declared target visible in delivery counts', ({ extraTarget, unresolvedTargets, withoutResult }) => {
    const trial = createTrial();
    trial.rows[1].fullResult.value.results[1].value.peerIds?.push(extraTarget);
    const report = computeFleetReceipts({
        ...trial,
        events: [...trial.events, createSendStarted(), createFormation(95, ['session-0', 'session-2'])]
    });
    expect(report).toMatchObject({ passed: false, unresolvedTargets });
    expect(report.agents[1]).toMatchObject({ targets: 3, withoutResult, formation: { status: 'unknown' } });
});

it('distinguishes explicit non-sent results, no peers and missing recipe results', () => {
    const trial = createTrial();
    const closed = trial.rows[0].fullResult.value.results[1].value.results?.[0];
    if (!closed) {
        throw new Error('Expected a send');
    }
    closed.result.status = 'closed';
    const send = trial.rows[1].fullResult.value.results[1];
    send.value.status = 'no-peers';
    send.value.results = [];
    trial.rows.pop();
    const report = computeFleetReceipts({
        ...trial,
        events: [...trial.events, createSendStarted(), createFormation(95, [])]
    });
    expect(report.agents[0]).toMatchObject({ notSent: 1, withoutResult: 0 });
    expect(report.agents[1]).toMatchObject({
        noPeers: true,
        withoutResult: 2,
        formation: { status: 'observed', withoutResultOutsideDesired: 2, omissionsMatchOutsideDesired: true }
    });
    expect(report.unavailableAgents).toEqual(['cloudflare-03']);
    expect(report.passed).toBe(false);
});

const agentId = 'cloudflare-03';
const control = { runId: 'trial', agentId, rootCommandId: 'distributed-dist-trial-start-cloudflare-03-rtc-absence-wait-recipe' };

const runtime = { runtimeId: 'private-runtime', generation: 1 };
const ordinals: Record<string, { event: number; result: number | undefined; }> = {
    [control.rootCommandId]: { event: 34, result: undefined },
    'rtc-absence-ensure-group': { event: 1, result: 1 },
    'rtc-absence-ensure-member': { event: 2, result: 2 },
    'rtc-absence-connect': { event: 3, result: 3 },
    'mixed-settle': { event: 26, result: undefined },
    'rtc-absence-send-control': { event: 28, result: 16 },
    'rtc-absence-positive-control': { event: 29, result: 17 },
    'rtc-absence-no-leak-probe': { event: 30, result: 18 },
    'rtc-absence-no-send-failures': { event: 31, result: 19 },
    'rtc-absence-stats': { event: 33, result: 20 }
};
const statsSnapshot = {
    atEpochMs: 15,
    status: 'running',
    counters: { commands: 19, events: 31, failures: 0, messages: 1, diagnostics: 0, reconnects: 0 },
    resultRetention: { retainedResults: 19, releasedResults: 0 },
    eventHistory: {
        ...runtime,
        policy: { mode: 'full' },
        totalEvents: 31,
        retainedEvents: 31,
        evictedEvents: 0,
        reconnects: 0,
        countsByKind: { event: 0, diagnostic: 0, message: 1, stats: 11, report: 0, result: 19, state: 0 },
        capture: { status: 'unattached' }
    }
};
const sendObservation = {
    commandId: 'rtc-absence-send-control',
    kind: 'rtc.send',
    transport: 'realtime',
    durationMs: 2,
    ok: true,
    status: 'sent'
};

function createCommandRow(commandId: string, kind: string, value: JsonComparisonObject | undefined): TrialCommand {
    const ok = value !== undefined;
    const { event, result } = ordinals[commandId];
    const payload = {
        capture: result === undefined ? undefined : { ...runtime, assignment: 0, ordinal: result, rootCommandId: control.rootCommandId },
        commandId,
        kind,
        ok,
        status: ok ? 'ok' : 'failed',
        startedAtEpochMs: 12,
        endedAtEpochMs: 15,
        durationMs: 3,
        value,
        error: ok ? undefined : { code: 'TIMEOUT', message: 'private-error' }
    };
    return {
        agentId,
        commandId,
        name: 'private-' + commandId,
        kind: 'rtc-diagnostic',
        status: 'event',
        atEpochMs: 15,
        value: {
            kind: 'result',
            topic: 'rallar.bb.command.result',
            eventId: 'private-' + commandId,
            atEpochMs: 15,
            history: { ...runtime, ordinal: event },
            commandId,
            control,
            payload
        }
    };
}

function createPartialTrial(): PartialTrial {
    const trial = createTrial();
    const missing = trial.rows.pop();
    if (!missing) {
        throw new Error('Missing fixture');
    }
    const [connect, send] = missing.fullResult.value.results;
    const positive = trial.events.find((row) => row.agentId === agentId);
    const commands = [
        createCommandRow(connect.commandId, 'rtc.connect', connect.value),
        createCommandRow('mixed-settle', 'loop', { commandId: 'mixed-settle', iterations: 11, childResultCount: 11, passed: 11, failed: 0, cancelled: false }),
        createCommandRow(send.commandId, 'rtc.send', { ...send.value, sendObservation }),
        createCommandRow('rtc-absence-positive-control', 'wait', { matched: true, event: positive?.value }),
        createCommandRow('rtc-absence-no-leak-probe', 'wait', { matched: false, absent: true }),
        createCommandRow('rtc-absence-no-send-failures', 'wait', { matched: false, absent: true }),
        createCommandRow('rtc-absence-stats', 'stats', statsSnapshot)
    ];
    return { ...trial, commands, events: [...commands, ...trial.events] };
}

it('shows the complete recipe in recipe order without completing the missing start or crediting the matrix', () => {
    const trial = createPartialTrial();
    const report = computeFleetReceipts({ ...trial, events: trial.events.toReversed() });
    expect(report.commandOnly).toEqual([{
        agentId,
        recipe: { status: 'missing' },
        send: {
            targets: 1,
            withoutResult: 0,
            notSent: 0,
            noPeers: false,
            selectedResults: null,
            selection: { status: 'invalid', omissions: { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 } }
        },
        commandPeerReceipts: { outbound: 0, inbound: 0 },
        sent: 1,
        outboundReceipts: 1,
        inboundReceipts: 1,
        steps: [
            { commandId: 'rtc-absence-connect', status: 'success' },
            { commandId: 'mixed-settle', status: 'success' },
            { commandId: 'rtc-absence-send-control', status: 'success' },
            { commandId: 'rtc-absence-positive-control', status: 'success' },
            { commandId: 'rtc-absence-no-leak-probe', status: 'success' },
            { commandId: 'rtc-absence-no-send-failures', status: 'success' },
            { commandId: 'rtc-absence-stats', status: 'success' }
        ]
    }]);
    const { commandOnly: _observations, ...verdict } = report;
    const { commandOnly: absent, ...baseline } = computeFleetReceipts({ ...trial, events: trial.events.slice(trial.commands.length) });
    expect(verdict).toEqual(baseline);
    expect(absent).toMatchObject([{
        agentId,
        sent: 0,
        outboundReceipts: 0,
        inboundReceipts: 0,
        steps: Array(7).fill({ status: 'missing' })
    }]);
    expect(report).toMatchObject({ passed: false, ready: 2, unavailableAgents: [agentId], delivery: { githubToCloudflare: { received: 0 } } });
    expect(JSON.stringify(report)).not.toMatch(/session-|client-|private-|trial/);
});

it('excludes present invalid final starts and ignores command evidence for participants with final starts', () => {
    const trial = createPartialTrial();
    const complete = createTrial();
    const events = [...trial.events, trial.commands[0]];
    expect(computeFleetReceipts({ ...complete, events })).toEqual(computeFleetReceipts(complete));
    const invalid = { agentId, commandId: control.rootCommandId, replayed: true };
    expect(computeFleetReceipts({ ...trial, rows: [...trial.rows, invalid] })).toMatchObject({
        unavailableAgents: [agentId],
        commandOnly: [],
        passed: false
    });
});

it('reports an explicit failed wait without a value separately from absent commands and matching receipts', () => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const failure = createCommandRow('rtc-absence-positive-control', 'wait', undefined);
    const events = [failure, send, connect, ...trial.events.slice(trial.commands.length)];
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.commandOnly).toEqual([{
        agentId,
        recipe: { status: 'missing' },
        send: {
            targets: 1,
            withoutResult: 0,
            notSent: 0,
            noPeers: false,
            selectedResults: null,
            selection: { status: 'invalid', omissions: { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 } }
        },
        commandPeerReceipts: { outbound: 0, inbound: 0 },
        sent: 1,
        outboundReceipts: 1,
        inboundReceipts: 1,
        steps: [
            { commandId: 'rtc-absence-connect', status: 'success' },
            { commandId: 'mixed-settle', status: 'missing' },
            { commandId: 'rtc-absence-send-control', status: 'success' },
            { commandId: 'rtc-absence-positive-control', status: 'failed' },
            { commandId: 'rtc-absence-no-leak-probe', status: 'missing' },
            { commandId: 'rtc-absence-no-send-failures', status: 'missing' },
            { commandId: 'rtc-absence-stats', status: 'missing' }
        ]
    }]);
    expect(JSON.stringify(report)).not.toContain('private-error');
});

const recipeSummary = {
    recipeId: 'rtc-absence-wait-recipe',
    invocation: { invocationId: 'private-invocation', recipeBodyId: 'private-body', eventHistory: { mode: 'full' } },
    childResultCount: 9,
    passed: 9,
    failed: 0
};

it('reports the nine-command runtime outcome even if all seven displayed child events are absent', () => {
    const trial = createPartialTrial();
    const root = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
    const report = computeFleetReceipts({ ...trial, events: [root] });
    expect(report.commandOnly[0]).toMatchObject({
        recipe: { status: 'success', childResultCount: 9, passed: 9, failed: 0 },
        steps: Array(7).fill({ status: 'missing' }),
        sent: 0
    });
    expect(report).toMatchObject({ passed: false, ready: 2, unavailableAgents: [agentId] });
    expect(JSON.stringify(report)).not.toMatch(/private-|trial|recipeId/);
});

it('reports a failed recipe alongside its failed wait without changing receipt or delivery evidence', () => {
    const trial = createPartialTrial();
    const wait = createCommandRow('rtc-absence-positive-control', 'wait', undefined);
    const events = [...trial.commands.slice(0, 3), wait, ...trial.events.slice(trial.commands.length)];
    const root = createCommandRow(control.rootCommandId, 'recipe.run', undefined);
    const value = { ...recipeSummary, childResultCount: 6, passed: 5, failed: 1 };
    const failed = { ...root, value: { ...root.value, payload: { ...root.value.payload, value } } };
    const report = computeFleetReceipts({ ...trial, events: [failed, ...events] });
    const baseline = computeFleetReceipts({ ...trial, events });
    expect(report).toEqual({
        ...baseline,
        commandOnly: [{ ...baseline.commandOnly[0], recipe: { status: 'failed', childResultCount: 6, passed: 5, failed: 1 } }]
    });
    expect(JSON.stringify(report)).not.toMatch(/private-|trial/);
    const impossible = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
    expect(computeFleetReceipts({ ...trial, events: [...events, impossible] }).commandOnly[0].recipe).toEqual({ status: 'ambiguous' });
});

it.each(['rtc-absence-ensure-group', 'rtc-absence-ensure-member'])(
    'checks %s failure against success without changing the displayed steps or receipts',
    async (id) => {
        const trial = createPartialTrial();
        const failure = createCommandRow(id, 'http.request', undefined);
        const root = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
        const rows = [root, failure, ...trial.events];
        const retained = await readFleetEvents(new Response(rows.toReversed().map((row) => JSON.stringify(row)).join('\n')), 'trial');
        expect(JSON.stringify(retained)).not.toContain('private-error');
        const baseline = computeFleetReceipts(trial);
        for (const events of [rows, retained]) {
            expect.soft(computeFleetReceipts({ ...trial, events })).toEqual({
                ...baseline,
                commandOnly: [{ ...baseline.commandOnly[0], recipe: { status: 'ambiguous' } }]
            });
        }
    }
);

it('preserves conflicting step IDs without retaining a setup response', async () => {
    const trial = createPartialTrial();
    const group = createCommandRow('rtc-absence-ensure-group', 'http.request', { body: 'private-http' });
    const rows = [...trial.events, { ...group, commandId: 'rtc-absence-positive-control' }];
    const retained = await readFleetEvents(new Response(rows.map((row) => JSON.stringify(row)).join('\n')), 'trial');
    expect(JSON.stringify(retained)).not.toContain('private-http');
    const direct = computeFleetReceipts({ ...trial, events: rows });
    expect(direct.commandOnly[0].steps[3].status).toBe('ambiguous');
    expect(computeFleetReceipts({ ...trial, events: retained })).toEqual(direct);
});

it('keeps an early membership failure and discards HTTP bodies and unrelated setup results', async () => {
    const trial = createPartialTrial();
    const group = createCommandRow('rtc-absence-ensure-group', 'http.request', { body: 'private-http' });
    const member = createCommandRow('rtc-absence-ensure-member', 'http.request', undefined);
    const foreign = createCommandRow('rtc-absence-ensure-member', 'http.request', { body: 'private-http' });
    const root = createCommandRow(control.rootCommandId, 'recipe.run', undefined);
    const counts = { childResultCount: 2, passed: 1, failed: 1 };
    const payload = { ...root.value.payload, value: { ...recipeSummary, ...counts } };
    const rows = [
        group,
        member,
        { ...foreign, value: { ...foreign.value, control: { ...control, rootCommandId: 'foreign' } } },
        { ...foreign, rootCommandId: 'foreign' },
        { ...root, value: { ...root.value, history: { ...runtime, ordinal: 3 }, payload } }
    ];
    const retained = await readFleetEvents(new Response(rows.map((row) => JSON.stringify(row)).join('\n')), 'trial');
    expect.soft(retained).toHaveLength(3);
    expect(JSON.stringify(retained)).not.toMatch(/private-http|private-error|foreign/);
    for (const events of [rows, retained.toReversed()]) {
        expect(computeFleetReceipts({ ...trial, events }).commandOnly[0]).toMatchObject({
            recipe: { status: 'failed', ...counts },
            steps: Array(7).fill({ status: 'missing' }),
            sent: 0
        });
    }
});

it.each([
    { connect: false, ordinal: 1, status: 'ambiguous' },
    { connect: false, ordinal: 9, status: 'ambiguous' },
    { connect: false, ordinal: 10, status: 'success' },
    { connect: true, ordinal: 21, status: 'ambiguous' },
    { connect: true, ordinal: 26, status: 'ambiguous' },
    { connect: true, ordinal: 27, status: 'success' }
])('requires room for all nine child results before ordinal $ordinal with connect=$connect', async ({ connect, ordinal, status }) => {
    const trial = createPartialTrial();
    const root = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
    const first = trial.commands[0];
    const rows = [{ ...root, value: { ...root.value, history: { ...runtime, ordinal } } }];
    if (connect) {
        rows.push({ ...first, value: { ...first.value, history: { ...runtime, ordinal: 20 } } });
    }
    const retained = await readFleetEvents(new Response(rows.toReversed().map((row) => JSON.stringify(row)).join('\n')), 'trial');
    for (const events of [rows, retained]) {
        expect.soft(computeFleetReceipts({ ...trial, events }).commandOnly[0].recipe.status).toBe(status);
    }
});

it('keeps a duplicated failed wait from disappearing behind a successful recipe summary', async () => {
    const trial = createPartialTrial();
    const wait = createCommandRow('rtc-absence-positive-control', 'wait', undefined);
    const root = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
    const events = [...trial.commands.slice(0, 3), wait, wait, ...trial.events.slice(trial.commands.length), root];
    for (const rows of [events, await readFleetEvents(new Response(events.toReversed().map((row) => JSON.stringify(row)).join('\n')), 'trial')]) {
        const observed = computeFleetReceipts({ ...trial, events: rows }).commandOnly[0];
        expect(observed.steps[3].status).toBe('ambiguous');
        expect(observed).toMatchObject({ sent: 1, outboundReceipts: 1, inboundReceipts: 1 });
        expect.soft(observed.recipe).toEqual({ status: 'ambiguous' });
    }
});

it('rejects a recipe summary carrying an otherwise valid and unused result capture', async () => {
    const trial = createPartialTrial();
    const root = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
    const capture = { ...runtime, assignment: 0, ordinal: 1, rootCommandId: control.rootCommandId };
    const payload = { ...root.value.payload, capture };
    const events = [...trial.events, { ...root, value: { ...root.value, payload } }];
    const retained = await readFleetEvents(new Response(events.map((row) => JSON.stringify(row)).join('\n')), 'trial');
    for (const rows of [events, retained]) {
        const observed = computeFleetReceipts({ ...trial, events: rows }).commandOnly[0];
        expect.soft(observed.recipe).toEqual({ status: 'ambiguous' });
        expect(observed).toMatchObject({ sent: 1, outboundReceipts: 1, inboundReceipts: 1 });
    }
});

it.each([
    { completedCommands: 2, totalCommands: 9, expected: { status: 'failed', childResultCount: 2, passed: 2, failed: 0 } },
    { completedCommands: 3, totalCommands: 9, expected: { status: 'ambiguous' } },
    { completedCommands: 2, totalCommands: 7, expected: { status: 'ambiguous' } }
])(
    'checks recorded deadline counts $completedCommands/$totalCommands before dropping timeout details',
    async ({ completedCommands, totalCommands, expected }) => {
        const trial = createPartialTrial();
        const root = createCommandRow(control.rootCommandId, 'recipe.run', undefined);
        const value = { ...recipeSummary, childResultCount: 2, passed: 2, failed: 0, timedOut: true };
        const error = { code: 'RALLAR_BLACK_BOX_RECIPE_TIMEOUT', message: 'private-timeout', details: { completedCommands, totalCommands } };
        const payload = { ...root.value.payload, value, error };
        const row = { ...root, value: { ...root.value, payload } };
        const retained = await readFleetEvents(new Response(JSON.stringify(row)), 'trial');
        expect(JSON.stringify(retained)).not.toMatch(/completedCommands|totalCommands|private-timeout/);
        for (const events of [[row], retained]) {
            expect.soft(computeFleetReceipts({ ...trial, events }).commandOnly[0].recipe).toEqual(expected);
        }
    }
);

it('isolates replayed, duplicate, conflicting and malformed recipe evidence from commands and receipts', () => {
    const trial = createPartialTrial();
    const root = createCommandRow(control.rootCommandId, 'recipe.run', recipeSummary);
    const event = root.value;
    const payload = event.payload;
    const invalidValues = [
        { recipeId: 'other' },
        { passed: 8 },
        { passed: 8, failed: 1 },
        { childResultCount: 7, passed: 7 },
        { childResultCount: 10, passed: 10 },
        { childResultCount: '9' },
        { passed: 10, failed: -1 },
        { failed: 0.5, passed: 8.5 },
        { cancelled: true },
        { timedOut: true },
        { replayed: true },
        { results: [trial.commands[0]] },
        { runId: 'other' },
        { agentId: 'github-02' },
        { commandId: 'other' },
        { rootCommandId: 'other' },
        { invocation: { ...recipeSummary.invocation, segment: { start: 0, end: 3, first: true } } }
    ];
    const invalidPayloads = [
        { replayed: true },
        { kind: 'loop' },
        { status: 'failed' },
        { durationMs: -1 },
        { commandId: 'other' },
        { error: { code: 'error', message: 'private-error' } },
        { value: undefined },
        { capture: { ...runtime, assignment: 0, ordinal: 21, rootCommandId: 'other' } },
        { capture: { ...runtime, assignment: 1, ordinal: 21, rootCommandId: control.rootCommandId } },
        ...invalidValues.map((fields) => ({ value: { ...recipeSummary, ...fields } }))
    ];
    const invalidEvents = [
        { control: { ...control, agentId: 'github-02' } },
        { replayed: true },
        { history: undefined },
        { history: { ...event.history, runtimeId: 'other' } },
        { history: { ...event.history, generation: 0 } },
        { history: trial.commands[2].value.history },
        { commandId: 'rtc-absence-send-control' },
        { rootCommandId: 'other' },
        { history: { ...event.history, ordinal: 32 } },
        { recipeId: 'other' },
        ...invalidPayloads.map((fields) => ({ payload: { ...payload, ...fields } }))
    ];
    const invalidRows = [
        { ...root, connection: 'other' },
        { ...root, action: 'stats' },
        { ...root, replayed: true },
        { ...root, runId: 'other' },
        { ...root, commandId: 'other' },
        { ...root, name: 'other' },
        ...invalidEvents.map((fields) => ({ ...root, value: { ...event, ...fields } }))
    ];
    const baseline = computeFleetReceipts(trial);
    for (const rows of [[root, root], ...invalidRows.map((row) => [row])]) {
        const report = computeFleetReceipts({ ...trial, events: [...trial.events, ...rows] });
        expect(report).toEqual({ ...baseline, commandOnly: [{ ...baseline.commandOnly[0], recipe: { status: 'ambiguous' } }] });
    }
});

it('allows a deadline or cancellation before a child fails but never counts multiple failed children', () => {
    const trial = createPartialTrial();
    const root = createCommandRow(control.rootCommandId, 'recipe.run', undefined);
    const counts = { childResultCount: 2, passed: 2, failed: 0 };
    const failed = { status: 'failed', ...counts };
    const ambiguous = { status: 'ambiguous' };
    for (
        const [status, flags, expected] of [
            ['failed', { timedOut: true }, failed],
            ['cancelled', { cancelled: true }, failed],
            ['failed', {}, ambiguous],
            ['failed', { passed: 0, failed: 2 }, ambiguous],
            ['failed', { timedOut: true, passed: 9, childResultCount: 9 }, ambiguous]
        ] as const
    ) {
        const value = { ...recipeSummary, ...counts, ...flags };
        const payload = { ...root.value.payload, status, value };
        const events = [{ ...root, value: { ...root.value, payload } }];
        expect(computeFleetReceipts({ ...trial, events }).commandOnly[0].recipe).toEqual(expected);
    }
});

it('requires one successful local connection with a unique identity before attributing later results', () => {
    const trial = createPartialTrial();
    const [connect, ...rest] = trial.events;
    const failed = createCommandRow('rtc-absence-connect', 'rtc.connect', undefined);
    const foreign = createCommandRow('rtc-absence-connect', 'rtc.connect', { roomId: 'other', sessionId: 'session-2', clientId: 'client-2' });
    const conflict = createCommandRow('rtc-absence-connect', 'rtc.connect', { roomId: 'trial', sessionId: 'session-0', clientId: 'client-2' });
    for (
        const [status, rows] of [
            ['missing', []],
            ['failed', [failed]],
            ['ambiguous', [connect, connect]],
            ['ambiguous', [{ ...connect, replayed: true }]],
            ['ambiguous', [foreign]],
            ['ambiguous', [conflict]]
        ] as const
    ) {
        const report = computeFleetReceipts({ ...trial, events: [...rows, ...rest] });
        const observation = report.commandOnly[0];
        expect(observation).toMatchObject({ agentId, sent: 0, outboundReceipts: 0, inboundReceipts: 0 });
        expect(observation.steps[0].status).toBe(status);
        expect(observation.steps.slice(1).every((step) => step.status === 'ambiguous')).toBe(true);
    }
});

it('isolates malformed, replayed, duplicate and mismatched results without losing independent receipt evidence', () => {
    const trial = createPartialTrial();
    const [connect, settle, send, positive, leak, failures, stats] = trial.commands;
    const receipts = trial.events.slice(trial.commands.length);
    const malformed = [
        { replayed: true },
        { commandId: 'wrong' },
        { kind: 'stats' },
        { status: 'failed' },
        { ok: 'true' },
        { durationMs: '3' },
        { value: { matched: true, absent: true } },
        { value: { matched: false, absent: true, timedOut: true } },
        { value: { matched: false, absent: true, cancelled: true } }
    ];
    const invalidRows = [
        { ...leak, replayed: true },
        { ...leak, status: 'report' },
        { ...leak, kind: 'step-result' },
        { ...leak, value: { ...leak.value, severity: 'error' } },
        { ...leak, value: { ...leak.value, replayed: true } },
        { ...leak, value: { ...leak.value, control: { ...control, runId: 'elsewhere' } } },
        { ...leak, value: { ...leak.value, control: { ...control, agentId: 'github-01' } } },
        { ...leak, value: { ...leak.value, control: { ...control, rootCommandId: 'foreign' } } },
        { ...leak, value: { ...leak.value, commandId: 'wrong' } },
        { ...leak, value: { ...leak.value, payload: null } },
        ...malformed.map((fields) => ({ ...leak, value: { ...leak.value, payload: { ...leak.value.payload, ...fields } } }))
    ];
    for (const invalid of invalidRows) {
        const events = [invalid, connect, settle, send, positive, failures, stats, ...receipts];
        const observed = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect(observed).toMatchObject({ sent: 1, outboundReceipts: 1, inboundReceipts: 1 });
        expect(observed.steps.map((step) => step.status)).toEqual(['success', 'success', 'success', 'success', 'ambiguous', 'success', 'success']);
    }
    const duplicate = computeFleetReceipts({ ...trial, events: [...trial.events, positive] });
    expect(duplicate.commandOnly[0]).toMatchObject({ sent: 1, outboundReceipts: 1, inboundReceipts: 1 });
    expect(duplicate.commandOnly[0].steps[3].status).toBe('ambiguous');
    const duplicateSend = computeFleetReceipts({ ...trial, events: [...trial.events, send] });
    expect(duplicateSend.commandOnly[0]).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 1 });
    expect(duplicateSend.commandOnly[0].steps[2].status).toBe('ambiguous');
});

it.each([
    { statuses: ['queued'], sent: 0 },
    { statuses: ['sent', 'queued'], sent: 1 },
    { statuses: ['sent', undefined], sent: 1 }
])('reports a successful browser send for $statuses and credits only explicitly sent peers', async ({ statuses, sent }) => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const peerIds = ['session-1', 'session-0'].slice(0, statuses.length);
    const diagnostics = {
        status: 'sent',
        actor: 'client-2',
        roomId: 'trial',
        transport: 'realtime',
        peerIds,
        results: statuses.flatMap((status, index) => status ? [{ peerId: peerIds[index], result: { status } }] : [])
    };
    const browser = createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        rallarRuntime: {
            ...createBrowserRallarRequiredMethodsTestDouble(),
            connect: async () => undefined,
            send: async () => diagnostics,
            refreshRoom: async () => undefined,
            close: async () => undefined,
            health: async () => undefined
        }
    });
    const result = await browser.run({
        kind: 'rtc.send',
        commandId: send.commandId,
        connection: 'absenceRtc',
        transport: 'realtime',
        send: { roomId: 'trial', data: { topic: 'black-box.absence.control' } }
    });
    expect(result.ok).toBe(true);
    const value = decodeJsonValue(result.value);
    if (!isApiJsonObject(value)) {
        throw new Error('Browser rejected peer diagnostics');
    }
    const row = createCommandRow(result.commandId, result.kind, value);
    const events = [connect, row, ...trial.events.slice(trial.commands.length)];
    const report = computeFleetReceipts({ ...trial, events });
    expect.soft(report.commandOnly[0].steps[2].status).toBe('success');
    expect(report.commandOnly[0]).toMatchObject({ sent, outboundReceipts: sent, inboundReceipts: 1 });
    expect(report).toMatchObject({ passed: false, ready: 2, delivery: { cloudflareToGithub: { sent: 0, received: 0 } } });
});

it.each(['closed', 'dropped', 'unknown'])('rejects a claimed successful command with a %s peer', (status) => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const value = { ...send.value.payload.value, results: [{ peerId: 'session-1', result: { status } }] };
    const events = [connect, createCommandRow(send.commandId, 'rtc.send', value), ...trial.events.slice(trial.commands.length)];
    expect(computeFleetReceipts({ ...trial, events }).commandOnly[0].steps[2].status).toBe('ambiguous');
});

it('never credits sends with contradictory result metadata or another agent’s provenance', () => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const receipts = trial.events.slice(trial.commands.length);
    for (
        const value of [
            { ...send.value, commandId: 'foreign' },
            { ...send.value, control: { ...control, agentId: 'github-02' } },
            { ...send.value, payload: { ...send.value.payload, status: 'failed' } },
            { ...send.value, payload: { ...send.value.payload, capture: { rootCommandId: 'foreign' } } },
            { ...send.value, payload: { ...send.value.payload, value: { ...send.value.payload.value, workspaceId: 'foreign' } } }
        ]
    ) {
        const report = computeFleetReceipts({ ...trial, events: [connect, { ...send, value }, ...receipts] });
        expect(report.commandOnly[0]).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 1 });
    }
});

it('requires a timed, identified result event with matching recorder copies when present', () => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const receipts = trial.events.slice(trial.commands.length);
    const minimal = { ...send, name: undefined, atEpochMs: undefined };
    const observed = computeFleetReceipts({ ...trial, events: [connect, minimal, ...receipts] }).commandOnly[0];
    expect(observed.steps[2].status).toBe('success');

    const event = send.value;
    for (
        const invalid of [
            { ...minimal, value: { ...event, eventId: undefined } },
            { ...minimal, value: { ...event, eventId: ' ' } },
            { ...minimal, value: { ...event, atEpochMs: undefined } },
            { ...minimal, value: { ...event, atEpochMs: '15' } },
            { ...minimal, value: { ...event, atEpochMs: -1 } },
            { ...send, name: 'other' },
            { ...send, atEpochMs: 16 },
            { ...send, value: { ...event, payload: { ...event.payload, durationMs: -1 } } }
        ]
    ) {
        const events = [connect, invalid, ...receipts];
        const observation = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect.soft(observation.steps[2].status).toBe('ambiguous');
        expect.soft(observation).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 1 });
    }
});

it.each(['event', 'result'])('disqualifies both steps reusing one %s ordinal regardless of arrival order', (sequence) => {
    const trial = createPartialTrial();
    const [connect, settle, send, positive, ...rest] = trial.commands;
    const conflict = sequence === 'event'
        ? { ...positive.value, history: send.value.history }
        : { ...positive.value, payload: { ...positive.value.payload, capture: send.value.payload.capture } };
    const rows = [connect, settle, send, { ...positive, value: conflict }, ...rest, ...trial.events.slice(trial.commands.length)];
    for (const events of [rows, rows.toReversed(), [...rows, positive], [positive, ...rows]]) {
        const observed = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect(observed.steps.map((step) => step.status)).toEqual(['success', 'success', 'ambiguous', 'ambiguous', 'success', 'success', 'success']);
        expect(observed).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 1 });
    }
});

it('rejects contradictory connection and wait values and does not count replayed receipt evidence', () => {
    const trial = createPartialTrial();
    const [connect, settle, send, positive] = trial.commands;
    const wrongActor = createCommandRow(connect.commandId, 'rtc.connect', { ...connect.value.payload.value, actor: 'other' });
    const conflict = computeFleetReceipts({ ...trial, events: [wrongActor, ...trial.events.slice(1)] });
    expect(conflict.commandOnly[0]).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 0 });
    const receipt = createTrial().events.find((row) => row.agentId === agentId);
    const replay = { ...receipt?.value, replayed: true };
    const replayed = createCommandRow(positive.commandId, 'wait', { matched: true, event: replay });
    const report = computeFleetReceipts({ ...trial, events: [connect, settle, send, replayed, { agentId, value: replay }] });
    expect(report.commandOnly[0].steps[3].status).toBe('ambiguous');
    expect(report.commandOnly[0].inboundReceipts).toBe(0);
});

it('withholds outbound credit when a send belongs to another runtime or conflicts with its event history', () => {
    const trial = createPartialTrial();
    const [connect, settle, send] = trial.commands;
    const otherRuntime = { ...runtime, runtimeId: 'foreign' };
    const otherGeneration = { ...runtime, generation: 0 };
    const conflicts = [
        [otherRuntime, runtime],
        [runtime, otherRuntime],
        [otherRuntime, otherRuntime],
        [otherGeneration, otherGeneration],
        [runtime, { ...runtime, assignment: 1 }],
        [runtime, { ...runtime, ordinal: Number.MAX_SAFE_INTEGER + 1 }]
    ];
    for (const [history, capture] of conflicts) {
        const value = {
            ...send.value,
            history: { ...send.value.history, ...history },
            payload: {
                ...send.value.payload,
                capture: { ...send.value.payload.capture, ...capture }
            }
        };
        const events = [connect, settle, { ...send, value }, ...trial.events.slice(3)];
        const observed = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect(observed).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 1 });
        expect(observed.steps[2].status).toBe('ambiguous');
        expect(observed.steps[3].status).toBe('success');
    }
});

it('attributes attached stats to this agent across resets and rejects malformed or foreign captures', () => {
    const trial = createPartialTrial();
    const identity = { runId: 'trial', agentId };
    const start = { ...runtime, ordinal: 1 };
    const continuous = { status: 'continuous', identity, start };
    const gap = { ...continuous, status: 'gap', reason: 'private-gap' };
    const afterReset = { ...gap, start: { ...start, generation: 0, ordinal: 100 } };
    const invalid = [
        { status: 'continuous' },
        { ...continuous, identity: { ...identity, runId: 'other' } },
        { ...gap, identity: { ...identity, agentId: 'github-01' } },
        { ...gap, start: undefined },
        { ...continuous, start: { ...start, runtimeId: 'foreign' } },
        { ...continuous, start: { ...start, generation: 2 } },
        { ...continuous, start: { ...start, ordinal: 0 } },
        { ...continuous, start: { ...start, ordinal: 33 } },
        { ...gap, reason: ' ' },
        { ...gap, reason: undefined },
        { ...continuous, status: 'unattached' }
    ];
    for (const capture of [continuous, gap, afterReset, ...invalid]) {
        const value = { ...statsSnapshot, eventHistory: { ...statsSnapshot.eventHistory, capture } };
        const stats = createCommandRow('rtc-absence-stats', 'stats', value);
        const events = trial.events.with(6, stats);
        const observed = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect.soft(observed.steps[6].status).toBe(invalid.includes(capture) ? 'ambiguous' : 'success');
        expect(observed).toMatchObject({ sent: 1, outboundReceipts: 1, inboundReceipts: 1 });
        expect(JSON.stringify(observed)).not.toContain('private-');
    }
});

it('requires complete runtime stats with nonnegative, consistent counts', () => {
    const trial = createPartialTrial();
    const { eventHistory, counters } = statsSnapshot;
    const values = [
        { ...statsSnapshot, counters: { ...counters, reconnects: 2 } },
        { ...statsSnapshot, eventHistory: { ...eventHistory, retainedEvents: 30 } },
        { ...statsSnapshot, eventHistory: { ...eventHistory, evictedEvents: 1 } },
        { ...statsSnapshot, eventHistory: { ...eventHistory, countsByKind: { ...eventHistory.countsByKind, result: 100 } } },
        { atEpochMs: 15, counters: { commands: -1 } },
        { ...statsSnapshot, counters: { ...statsSnapshot.counters, commands: -1 } },
        { ...statsSnapshot, counters: { commands: 19 } },
        { ...statsSnapshot, status: 'unknown' },
        { ...statsSnapshot, eventHistory: undefined },
        { ...statsSnapshot, eventHistory: { ...statsSnapshot.eventHistory, runtimeId: 'foreign' } },
        { ...statsSnapshot, resultRetention: { retainedResults: 19 } }
    ];
    for (const value of values) {
        const stats = createCommandRow('rtc-absence-stats', 'stats', value);
        const events = trial.events.with(6, stats);
        const observed = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect(observed.steps[6].status).toBe('ambiguous');
        expect(observed).toMatchObject({ sent: 1, outboundReceipts: 1, inboundReceipts: 1 });
    }
});

it('rejects send observations that contradict successful peer diagnostics', () => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    for (const conflict of [{ ok: false }, { commandId: 'other' }, { kind: 'ws.send' }, { transport: 'messages.rtc' }, { status: 'no-peers' }]) {
        const value = { ...send.value.payload.value, sendObservation: { ...sendObservation, ...conflict } };
        const events = [connect, createCommandRow(send.commandId, 'rtc.send', value), ...trial.events.slice(trial.commands.length)];
        const observed = computeFleetReceipts({ ...trial, events }).commandOnly[0];
        expect(observed).toMatchObject({ sent: 0, outboundReceipts: 0, inboundReceipts: 1 });
        expect(observed.steps[2].status).toBe('ambiguous');
    }
});

it('replays fleet files offline and separates delivery failures from invalid inputs', () => {
    const root = mkdtempSync(join(tmpdir(), 'fleet-replay-'));
    const results = join(root, 'results.jsonl');
    const events = join(root, 'events.jsonl');
    const verify = (count = '2') =>
        spawnSync(process.execPath, ['scripts/hosted-rallar/mixed-rtc/verify.ts', 'trial', '--fleet', count, '1', results, events], { encoding: 'utf8' });
    try {
        for (const trial of [createTrial(), createPartialTrial()]) {
            const replayTrial = {
                ...trial,
                events: [...trial.events, createSendStarted(), createFormation(95, ['session-0'])]
            };
            writeFileSync(results, trial.rows.map((row) => JSON.stringify(row)).join('\n'));
            writeFileSync(events, replayTrial.events.map((row) => JSON.stringify(row)).join('\n'));
            const processResult = verify();
            expect(processResult.status, processResult.stderr).toBe(trial.rows.length === 3 ? 0 : 1);
            expect(JSON.parse(processResult.stdout)).toEqual(computeFleetReceipts(replayTrial));
        }
        expect(verify('1').status).toBe(2);
        expect(verify('6').status).toBe(2);
        writeFileSync(events, 'private-invalid-row');
        const failure = verify();
        expect(failure.status).toBe(2);
        expect(failure.stdout + failure.stderr).not.toContain('private-invalid-row');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

function createSendStarted(
    peerIds = ['session-0', 'session-2'],
    refOverrides: JsonComparisonObject = {},
    payloadOverrides: JsonComparisonObject = {}
): JsonComparisonObject {
    const roomRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'trial', ...refOverrides };
    const topic = 'rallar.browser.realtime.send_started';
    const sender = { connection: 'absenceRtc', transport: 'realtime', actor: 'client-1' };
    return {
        agentId: 'github-02',
        atEpochMs: 999,
        value: {
            kind: 'diagnostic',
            topic,
            ...sender,
            payload: {
                topic,
                ...sender,
                atEpochMs: 100,
                applicationId: roomRef.applicationId,
                workspaceId: roomRef.workspaceId,
                roomId: roomRef.groupId,
                roomRef,
                data: { roomRef, peerIds },
                ...payloadOverrides
            }
        }
    };
}

interface FormationEventOverrides {
    readonly readyPeerIds?: readonly string[];
    readonly roomRef?: JsonComparisonObject;
    readonly payload?: JsonComparisonObject;
}

function createFormation(
    atEpochMs: number,
    desiredPeerIds: readonly string[],
    overrides: FormationEventOverrides = {}
): JsonComparisonObject {
    const roomRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'trial', ...overrides.roomRef };
    const topic = 'rallar.browser.formation.changed';
    return {
        agentId: 'github-02',
        atEpochMs: 1001,
        value: {
            kind: 'diagnostic',
            topic,
            payload: {
                topic,
                atEpochMs,
                applicationId: roomRef.applicationId,
                workspaceId: roomRef.workspaceId,
                roomId: roomRef.groupId,
                data: { roomRef, room: { desiredPeerIds, readyPeerIds: overrides.readyPeerIds ?? desiredPeerIds } },
                ...overrides.payload
            }
        }
    };
}

it('correlates unique partial peers without moving commands into final delivery', async () => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const other = 'github-02';
    const peerCommands = [connect, send].map((row, i) => {
        const value = createTrial().rows[1].fullResult.value.results[i].value;
        const history = { ...row.value.history, runtimeId: 'private-other' };
        const payload = { ...row.value.payload, capture: undefined, value };
        return { agentId: other, commandId: row.commandId, value: { ...row.value, history, control: undefined, payload } };
    });
    const rows = trial.rows.slice(0, 1);
    const messages = createTrial().events;
    const commands = [connect, send, ...peerCommands];
    const events = [...commands, ...messages];
    const retained = await readFleetEvents(new Response(events.toReversed().map((row) => JSON.stringify(row)).join('\n')), 'trial');
    const report = computeFleetReceipts({ ...trial, rows, events: retained });
    expect(report).toMatchObject({ passed: false, ready: 1, diagnosis: { targets: 1 }, delivery: { githubToCloudflare: { received: 0 } } });
    expect(report.commandOnly).toMatchObject([
        { agentId: other, sent: 2, outboundReceipts: 2, inboundReceipts: 2, commandPeerReceipts: { outbound: 1, inbound: 1 } },
        { agentId, sent: 1, outboundReceipts: 1, inboundReceipts: 1, commandPeerReceipts: { outbound: 1, inbound: 1 } }
    ]);
    expect(JSON.stringify(report)).not.toMatch(/client-|session-|private-/);
    const last = messages[3];
    for (
        const invalid of [[last, last], [{ ...last, runId: 'foreign' }], [{ ...last, agentId: 'github-01' }], [{ ...last, value: { ...last.value, control } }]]
    ) {
        const partial = computeFleetReceipts({ ...trial, rows, events: [...commands, ...messages.slice(0, 3), ...invalid] });
        expect(partial.commandOnly[1]).toMatchObject({ outboundReceipts: 0, inboundReceipts: 1 });
    }
    const conflict = {
        ...peerCommands[0],
        value: { ...peerCommands[0].value, payload: { ...peerCommands[0].value.payload, value: connect.value.payload.value } }
    };
    const ambiguous = computeFleetReceipts({ ...trial, rows, events: events.with(2, conflict) });
    expect(ambiguous.commandOnly).toMatchObject(Array(2).fill({ sent: 0, outboundReceipts: 0, inboundReceipts: 0 }));
});

const connectingRoom = { state: 'connecting', desiredPeerIds: ['session-1', 'session-0'], readyPeerIds: ['session-1'] };
const failedPeer = { ok: false, status: 'failed', error: { code: 'RALLAR_BB_RTC_PEER_SEND_FAILED', message: 'private-error' } };
const noPeers = { ok: false, status: 'failed', error: { code: 'RALLAR_BB_RTC_NO_PEERS', message: 'private-error' } };
it.each([
    {
        outcome: { ok: true, status: 'ok' },
        room: connectingRoom,
        status: 'sent',
        results: [{ peerId: 'session-1', laneId: 'realtime', result: { status: 'sent' } }],
        sent: 1,
        expected: {
            selectedResults: 1,
            withoutResult: 1,
            notSent: 0,
            noPeers: false,
            selection: { room: { readiness: 'partially-ready' }, omissions: { desiredNotReady: 1 } }
        }
    },
    {
        outcome: failedPeer,
        room: connectingRoom,
        status: 'sent',
        results: [{ peerId: 'session-1', laneId: 'realtime', result: { status: 'closed' } }],
        sent: 0,
        expected: {
            selectedResults: 1,
            withoutResult: 1,
            notSent: 1,
            noPeers: false,
            selection: { room: { readiness: 'partially-ready' }, omissions: { desiredNotReady: 1 } }
        }
    },
    {
        outcome: noPeers,
        room: { ...connectingRoom, readyPeerIds: [] },
        status: 'no-peers',
        results: [],
        sent: 0,
        expected: {
            selectedResults: 0,
            withoutResult: 2,
            notSent: 0,
            noPeers: true,
            selection: { room: { readiness: 'none-ready' }, omissions: { desiredNotReady: 2 } }
        }
    }
])('keeps command-only selection and gaps separate from send credit %#', ({ outcome, room, status, results, sent, expected }) => {
    const trial = createPartialTrial();
    const [connect, , send] = trial.commands;
    const value = {
        actor: 'client-2',
        roomId: 'trial',
        roomRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'trial' },
        laneId: 'realtime',
        connection: 'absenceRtc',
        transport: 'realtime',
        selection: { source: 'explicit', room },
        peerIds: ['session-1', 'session-0'],
        status,
        results
    };
    const payload = { ...send.value.payload, value, ...outcome };
    const events = [connect, { ...send, value: { ...send.value, payload } }, ...createTrial().events];
    const report = computeFleetReceipts({ ...trial, events });
    expect(report.commandOnly[0]).toMatchObject({ sent, outboundReceipts: sent, send: { targets: 2, ...expected } });
    expect(report.passed).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/client-|session-|private-/);
});

it('does not attribute diagnostic receipts to colliding final connections or conflicting root commands', () => {
    const trial = createPartialTrial();
    const duplicate = createTrial().rows[0];
    const connection = duplicate.fullResult.value.results[0];
    connection.value = { ...connection.value, sessionId: 'session-1' };
    const conflict = computeFleetReceipts({
        ...trial,
        roster: { ...trial.roster, github: trial.roster.github.toReversed() },
        rows: [trial.rows[1], duplicate]
    });
    expect(conflict.commandOnly[0]).toMatchObject({ sent: 1, inboundReceipts: 0, outboundReceipts: 0 });
    const [connect, , send] = trial.commands;
    for (const invalid of [{ ...send, rootCommandId: 'other' }, { ...send, value: { ...send.value, rootCommandId: 'other' } }]) {
        const report = computeFleetReceipts({ ...trial, events: [connect, invalid, ...createTrial().events] });
        expect(report.commandOnly[0]).toMatchObject({ sent: 0, inboundReceipts: 1, outboundReceipts: 0 });
    }
});

const foreignScope = [{ runId: 'foreign' }, { agentId: 'foreign' }, { rootCommandId: 'foreign' }, { capture: { rootCommandId: 'foreign' } }];

it.each(foreignScope.flatMap((fields) =>
    [
        { fields, subject: 'connect', outboundReceipts: 0 },
        { fields, subject: 'connectValue', outboundReceipts: 0 },
        { fields, subject: 'send', outboundReceipts: 1 },
        { fields, subject: 'sendValue', outboundReceipts: 1 }
    ] as const
))('withholds diagnostic receipts on conflicting final child scope $subject $fields', ({ fields, subject, outboundReceipts }) => {
    const trial = createTrial();
    const [connect, send] = trial.rows[1].fullResult.value.results;
    const partial = { ...trial, rows: trial.rows.slice(0, 2), events: createPartialTrial().events };
    expect(computeFleetReceipts(partial).commandOnly[0]).toMatchObject({ inboundReceipts: 1, outboundReceipts: 1 });
    const children = { connect, send, connectValue: connect.value, sendValue: send.value };
    Object.assign(children[subject], fields);
    expect(computeFleetReceipts(partial).commandOnly[0]).toMatchObject({ sent: 1, inboundReceipts: 0, outboundReceipts });
    expect(computeFleetReceipts(trial).passed).toBe(true);
});

it.each([
    { history: { runtimeId: 'private-final', generation: 1 }, outboundReceipts: 1 },
    { history: { runtimeId: 'other', generation: 1 }, outboundReceipts: 0 },
    { history: { runtimeId: 'private-final', generation: 2 }, outboundReceipts: 0 }
])('checks final connection capture against recipient history %#', ({ history, outboundReceipts }) => {
    const trial = createTrial();
    const final = trial.rows[1];
    const capture = { runtimeId: 'private-final', generation: 1, rootCommandId: final.commandId, assignment: 0, ordinal: 3 };
    Object.assign(final.fullResult.value.results[0], { capture });
    Object.assign(trial.events[3].value, { history: { ...history, ordinal: 10 } });
    const report = computeFleetReceipts({ ...trial, rows: trial.rows.slice(0, 2), events: [...createPartialTrial().commands, ...trial.events] });
    expect(report.commandOnly[0]).toMatchObject({ inboundReceipts: 1, outboundReceipts, commandPeerReceipts: { inbound: 0, outbound: 0 } });
    expect(computeFleetReceipts(trial).passed).toBe(true);
    expect(JSON.stringify(report)).not.toContain('private-final');
});
