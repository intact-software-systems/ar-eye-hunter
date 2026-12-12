import { expect, it } from 'vitest';

import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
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

function createTrial(edges = [[1], [0, 2], [1]]) {
    const plan = computeMixedFleet('2', String(edges.length - 2));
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
