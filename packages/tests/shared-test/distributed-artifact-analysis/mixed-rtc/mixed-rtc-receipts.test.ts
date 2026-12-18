import { expect, it } from 'vitest';

import type { JsonComparisonObject } from '@shared-test/json-compare/compare-json-values.ts';
import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeMixedRtcReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';

interface TrialStart {
    readonly row: JsonComparisonObject & {
        ok: boolean;
        fullResult: JsonComparisonObject & { value: { results: JsonComparisonObject[]; }; };
    };
    readonly event: JsonComparisonObject & { payload: { remotePeerId: string; data: { actor: string; marker: string; }; }; };
    readonly send: JsonComparisonObject & { results: { result: { status: string; }; }[]; };
    readonly connection: JsonComparisonObject & { sessionId: string; };
}

function createStart(agentId: string, local: string, remote: string): TrialStart {
    const commandId = 'distributed-dist-trial-start-' + agentId + '-rtc-absence-wait-recipe';
    const event = {
        connection: 'absenceRtc',
        kind: 'message',
        transport: 'realtime',
        topic: 'rallar.browser.realtime.message',
        payload: {
            roomId: 'trial',
            peerId: local,
            remotePeerId: remote,
            data: {
                topic: 'black-box.absence.control',
                marker: 'same-room-positive-control',
                actor: 'actor-' + remote
            }
        }
    };
    const connection = { clientId: 'actor-' + local, sessionId: local, roomId: 'trial' };
    const send = {
        roomId: 'trial',
        actor: 'actor-' + local,
        peerIds: [remote],
        status: 'sent',
        results: [{ peerId: remote, result: { status: 'sent' } }]
    };
    const results = [
        { commandId: 'rtc-absence-connect', ok: true, value: connection },
        {
            commandId: 'mixed-connected',
            kind: 'barrier',
            ok: true,
            value: { barrierId: 'mixed-connected', outcome: 'released', arrivedAgentIds: ['github-01', 'cloudflare-02'] }
        },
        { commandId: 'rtc-absence-send-control', ok: true, value: send },
        { commandId: 'rtc-absence-positive-control', ok: true, value: { event } }
    ];
    const row = { agentId, commandId, ok: true, status: 'SUCCESS', replayed: false, fullResult: { commandId, ok: true, value: { results } } };
    return { row, event, send, connection };
}

it.each(['failed', 'incomplete', 'missing', 'duplicate', 'late', 'wrong kind', 'foreign root', 'foreign runtime'])(
    'preserves both deliveries but rejects invalid final connection barrier evidence (%s)',
    (scenario) => {
        const github = createStart('github-01', 'a', 'b');
        const cloudflare = createStart('cloudflare-02', 'b', 'a');
        const rows = [github.row, cloudflare.row];
        const roster = { github: ['github-01'], cloudflare: ['cloudflare-02'] };
        const events = [github, cloudflare].map(({ row, event }) => ({ agentId: row.agentId, value: event }));
        const results = github.row.fullResult.value.results;
        const [barrier] = results.splice(1, 1);
        const value = { barrierId: 'mixed-connected', outcome: 'released', arrivedAgentIds: ['github-01'] };
        switch (scenario) {
            case 'failed':
                results.splice(1, 0, { ...barrier, value: { ...value, outcome: 'failed', arrivedAgentIds: [] } });
                break;
            case 'incomplete':
                results.splice(1, 0, { ...barrier, value });
                break;
            case 'duplicate':
                results.splice(1, 0, barrier, barrier);
                break;
            case 'late':
                results.push(barrier);
                break;
            case 'wrong kind':
                results.splice(1, 0, { ...barrier, kind: 'wait' });
                break;
            case 'foreign root':
                results.splice(1, 0, { ...barrier, capture: { rootCommandId: 'other' } });
                break;
            case 'foreign runtime':
                Object.assign(results[0], { capture: { runtimeId: 'local', generation: 1 } });
                results.splice(1, 0, { ...barrier, capture: { runtimeId: 'other', generation: 1 } });
                break;
        }
        expect.soft(computeMixedRtcReceipts('trial', rows, [])).toMatchObject({
            passed: false,
            githubToCloudflare: true,
            cloudflareToGithub: true
        });
        expect(computeFleetReceipts({ runId: 'trial', rows, roster, events })).toMatchObject({
            passed: false,
            invalidParticipants: 1,
            delivery: { githubToCloudflare: { received: 1 }, cloudflareToGithub: { received: 1 } }
        });
    }
);

it('requires exactly the two planned starts and binds both directions to the connected sessions', () => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    const rows = [github.row, cloudflare.row];
    const extra = createStart('extra', 'c', 'a');
    expect.soft(computeMixedRtcReceipts('trial', [...rows, extra.row], []).passed).toBe(false);

    cloudflare.connection.sessionId = 'c';
    expect(computeMixedRtcReceipts('trial', rows, [])).toMatchObject({
        githubToCloudflare: false,
        cloudflareToGithub: false,
        passed: false
    });
});

it.each([
    { roomId: 'foreign' },
    { roomRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'foreign' } },
    { peerIds: ['c'] },
    { status: 'no-peers' }
])('rejects a contradictory send declaration %j while preserving the other direction', (contradiction) => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    Object.assign(github.send, contradiction);
    expect(computeMixedRtcReceipts('trial', [github.row, cloudflare.row], [])).toMatchObject({
        githubToCloudflare: false,
        cloudflareToGithub: true,
        passed: false
    });
});

it('reports each direction independently and keeps route observations in order', () => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    const rows = [github.row, cloudflare.row];
    const sample = { runId: 'trial', agentId: 'cloudflare-02', selected: true, local: 'prflx', remote: 'relay', currentRoundTripTime: 0.171 };
    expect(computeMixedRtcReceipts('trial', rows, [sample, { ...sample, remote: 'host' }, { ...sample, selected: false }])).toEqual({
        githubToCloudflare: true,
        cloudflareToGithub: true,
        passed: true,
        observations: [{ agentId: 'cloudflare-02', route: 'TURN', iceRttMs: 171 }, { agentId: 'cloudflare-02', route: 'direct', iceRttMs: 171 }]
    });
    cloudflare.event.payload.data.actor = 'actor-b';
    expect(computeMixedRtcReceipts('trial', rows, [])).toEqual({
        githubToCloudflare: false,
        cloudflareToGithub: true,
        passed: false,
        observations: []
    });
});

it('refuses replay, stale runs, ambiguous starts, invalid evidence and failed sends', () => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    const rows = [github.row, cloudflare.row];
    for (const invalid of [[github.row], [...rows, github.row], [null, ...rows], [{ ...github.row, replayed: true }, cloudflare.row]]) {
        expect(computeMixedRtcReceipts('trial', invalid, []).passed).toBe(false);
    }
    expect(computeMixedRtcReceipts('other', rows, []).passed).toBe(false);
    github.send.results[0].result.status = 'failed';
    expect(computeMixedRtcReceipts('trial', rows, []).githubToCloudflare).toBe(false);
    github.send.results[0].result.status = 'sent';
    cloudflare.event.payload.remotePeerId = 'b';
    expect(computeMixedRtcReceipts('trial', rows, []).passed).toBe(false);
    cloudflare.event.payload.remotePeerId = 'a';
    github.event.payload.data.marker = 'stale';
    expect(computeMixedRtcReceipts('trial', rows, []).cloudflareToGithub).toBe(false);
});

it('never infers direct from partial, unrelated or unselected evidence', () => {
    const sample = { runId: 'trial', agentId: 'github-01', selected: true, local: 'host' };
    expect(computeMixedRtcReceipts('trial', [], [sample, { ...sample, runId: 'old' }, { ...sample, agentId: 'extra' }]).observations)
        .toEqual([{ agentId: 'github-01', route: 'unknown', iceRttMs: undefined }]);
});

it('preserves the confirmed direction when the opposite wait times out', () => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    cloudflare.row.fullResult.value.results.pop();
    cloudflare.row.ok = false;
    expect(computeMixedRtcReceipts('trial', [github.row, cloudflare.row], [])).toMatchObject({
        githubToCloudflare: false,
        cloudflareToGithub: true,
        passed: false
    });
});

it.each([
    { replayed: true },
    { workspaceId: 'foreign' },
    { payload: { replayed: true } },
    { payload: { roomRef: { applicationId: 'rallar-server', workspaceId: 'foreign', groupId: 'trial' } } }
])('withholds only the affected direction for a replayed or foreign control %j', ({ payload, ...event }) => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    Object.assign(cloudflare.event, event);
    Object.assign(cloudflare.event.payload, payload);
    expect(computeMixedRtcReceipts('trial', [github.row, cloudflare.row], [])).toMatchObject({
        githubToCloudflare: false,
        cloudflareToGithub: true,
        passed: false
    });
});

it.each([
    { runId: 'foreign' },
    { agentId: 'other' },
    { kind: 'wrong' },
    { rootCommandId: 'wrong' },
    { capture: { rootCommandId: 'wrong' } }
])('rejects conflicting start identity %j for collection and qualification', (conflict) => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    Object.assign(github.row.fullResult, conflict);
    const rows = [github.row, cloudflare.row];
    const roster = { github: ['github-01'], cloudflare: ['cloudflare-02'] };
    const events = [github, cloudflare].map(({ row, event }) => ({ agentId: row.agentId, value: event }));
    expect.soft(computeMixedRtcReceipts('trial', rows, []).passed).toBe(false);
    expect(computeFleetReceipts({ runId: 'trial', roster, rows, events })).toMatchObject({
        passed: false,
        startResults: [{ agentId: 'github-01', status: 'invalid' }, { agentId: 'cloudflare-02', status: 'recorded' }]
    });
});

it.each([{ status: 'failed' }, { replayed: true }, { recipeId: 'different' }])(
    'disqualifies a contradictory recorded recipe %j',
    ({ recipeId, ...result }) => {
        const github = createStart('github-01', 'a', 'b');
        const cloudflare = createStart('cloudflare-02', 'b', 'a');
        Object.assign(github.row.fullResult, result);
        if (recipeId) {
            Object.assign(github.row.fullResult.value, { recipeId });
        }
        expect(computeMixedRtcReceipts('trial', [github.row, cloudflare.row], []).passed).toBe(false);
    }
);

it.each([
    { workspaceId: 'foreign' },
    { roomRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'other' } }
])('withholds both directions and fleet readiness for a foreign connection %j', (scope) => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    Object.assign(github.connection, scope);
    const rows = [github.row, cloudflare.row];
    const roster = { github: ['github-01'], cloudflare: ['cloudflare-02'] };
    const events = [github, cloudflare].map(({ row, event }) => ({ agentId: row.agentId, value: event }));
    expect.soft(computeMixedRtcReceipts('trial', rows, [])).toMatchObject({ passed: false, githubToCloudflare: false, cloudflareToGithub: false });
    expect(computeFleetReceipts({ runId: 'trial', roster, rows, events })).toMatchObject({ passed: false, ready: 1, unavailableAgents: ['github-01'] });
});

it.each([{ status: 'failed' }, { replayed: true }])('rejects a contradictory successful child %j without losing unrelated controls', (contradiction) => {
    const github = createStart('github-01', 'a', 'b');
    const cloudflare = createStart('cloudflare-02', 'b', 'a');
    const rows = [github.row, cloudflare.row];
    const results = github.row.fullResult.value.results;
    const stats = { commandId: 'rtc-absence-stats', ok: true, ...contradiction };
    const fullResult = { ...github.row.fullResult, value: { results: [...results, stats] } };
    const withStats = [{ ...github.row, fullResult }, cloudflare.row];
    expect.soft(computeMixedRtcReceipts('trial', withStats, [])).toMatchObject({ passed: false, githubToCloudflare: true, cloudflareToGithub: true });

    Object.assign(results[2], contradiction);
    expect(computeMixedRtcReceipts('trial', rows, [])).toMatchObject({ passed: false, githubToCloudflare: false, cloudflareToGithub: true });
});
