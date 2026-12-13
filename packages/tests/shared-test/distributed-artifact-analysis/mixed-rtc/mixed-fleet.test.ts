import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import type { JsonComparisonObject } from '@shared-test/json-compare/compare-json-values.ts';
import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeIceSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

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

function createTrial(edges = [[1], [0, 2], [1]], local = 2) {
    const plan = computeMixedFleet(String(local), String(edges.length - local));
    if (!plan) {
        throw new Error('Invalid fixture');
    }
    const agents = [...plan.roster.github, ...plan.roster.cloudflare];
    const rows = agents.map((agentId, index) => {
        const commandId = 'distributed-dist-trial-start-' + agentId + '-rtc-absence-wait-recipe';
        const peerIds = edges[index].map((peer) => 'session-' + peer);
        const results = [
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
    });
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

it('checks every targeted neighbor in both directions without assuming a complete mesh', () => {
    const trial = createTrial();
    const report = computeFleetReceipts(trial);
    expect(report.passed).toBe(true);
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

it('rejects disconnected reciprocal pairs even when both provider directions pass', () => {
    const trial = createTrial([[2], [3], [0], [1]]);
    const report = computeFleetReceipts(trial);
    expect(report.delivery.githubToCloudflare.received).toBe(2);
    expect(report.delivery.cloudflareToGithub.received).toBe(2);
    expect(report.passed).toBe(false);
});

it('rejects unplanned participants, mismatched senders and asymmetric targets', () => {
    const trial = createTrial();
    const extra = { ...trial.rows[0], agentId: 'extra', commandId: 'distributed-dist-trial-start-extra-rtc-absence-wait-recipe' };
    expect(computeFleetReceipts({ ...trial, rows: [...trial.rows, extra] }).passed).toBe(false);
    trial.events[0].value.payload.data.actor = 'other';
    expect(computeFleetReceipts(trial).passed).toBe(false);
    expect(computeFleetReceipts(createTrial([[1], [2], [1]])).passed).toBe(false);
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
    const edges = Array.from({ length: 30 }, (_, index) => [index - 1, index + 1].filter((peer) => peer >= 0 && peer < 30));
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
    expect(computeFleetReceipts(trial)).toMatchObject({ passed: false, ready: 2, unresolvedTargets: 1 });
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
        [sendStarted, snapshot, createFormation(96, ['session-0', 'session-0'])]
    ];
    for (const observations of invalidObservations) {
        const report = computeFleetReceipts({ ...trial, events: [...trial.events, ...observations] });
        expect(report.agents[1]).toMatchObject({ formation: { status: 'unknown' } });
        expect(report.passed).toBe(true);
    }

    const send = trial.rows[1].fullResult.value.results[1].value;
    Object.assign(send, { workspaceId: 'foreign' });
    expect(
        computeFleetReceipts({ ...trial, events: [...trial.events, sendStarted, snapshot] }).agents[1]
    ).toMatchObject({ formation: { status: 'unknown' } });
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

function createPartialTrial() {
    const trial = createTrial();
    const missing = trial.rows.pop();
    if (!missing) {
        throw new Error('Missing fixture');
    }
    const commands = missing.fullResult.value.results.map((payload) => ({
        agentId: missing.agentId,
        commandId: payload.commandId,
        value: { kind: 'result', topic: 'rallar.bb.command.result', payload }
    }));
    return { ...trial, events: [...commands, ...trial.events] };
}

it('recovers scoped commands separately without completing a missing start or crediting the matrix', () => {
    const trial = createPartialTrial();
    const report = computeFleetReceipts(trial);
    expect(report.commandOnly).toEqual([{ agentId: 'cloudflare-03', sent: 1, outboundReceipts: 1, inboundReceipts: 1 }]);
    expect(report.delivery.githubToCloudflare.received).toBe(0);
    expect(report.passed).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/session-|client-/);
});

it('rejects duplicate, replayed, unscoped and conflicting recovery evidence', () => {
    const trial = createPartialTrial();
    const [connect, ...rest] = trial.events;
    expect(computeFleetReceipts({ ...trial, events: [connect, ...trial.events] }).commandOnly).toEqual([]);
    expect(computeFleetReceipts({ ...trial, events: [{ ...connect, replayed: true }, ...rest] }).commandOnly).toEqual([]);
    const payload = connect.value.payload;
    if (!('commandId' in payload)) {
        throw new Error('Missing connect');
    }
    payload.value.roomId = 'other';
    expect(computeFleetReceipts(trial).commandOnly).toEqual([]);
    payload.value.roomId = 'trial';
    payload.value.sessionId = 'session-0';
    expect(computeFleetReceipts(trial).commandOnly).toEqual([]);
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
                data: { roomRef, room: { desiredPeerIds, readyPeerIds: desiredPeerIds } },
                ...overrides.payload
            }
        }
    };
}
