import { expect, it } from 'vitest';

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
    const report = computeFleetReceipts(trial);
    expect(report.agents[0]).toMatchObject({ notSent: 1, withoutResult: 0 });
    expect(report.agents[1]).toMatchObject({ noPeers: true, withoutResult: 2 });
    expect(report.unavailableAgents).toEqual(['cloudflare-03']);
    expect(report.passed).toBe(false);
});
