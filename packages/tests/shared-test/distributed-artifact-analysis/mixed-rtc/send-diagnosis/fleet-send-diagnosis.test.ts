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
import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';

const agentId = 'github-01';
const roomRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'trial' };
const room = {
    state: 'connecting',
    desiredPeerIds: ['private-ready', 'private-pending', 'private-closed', 'private-sent'],
    readyPeerIds: ['private-ready', 'private-sent']
};
const selection = { source: 'explicit', room };
const layout = { groupRevision: 35, presenceRevision: 7, version: 7, state: 'active' };
const peerIds = [...room.desiredPeerIds, 'private-outside'];
const results = [
    { peerId: 'private-closed', laneId: 'realtime', result: { status: 'closed' } },
    { peerId: 'private-sent', laneId: 'realtime', result: { status: 'sent' } }
];

const receiverId = 'distributed-dist-trial-start-cloudflare-02-rtc-absence-wait-recipe';
const connectedReceiver = {
    commandId: receiverId,
    agentId: 'cloudflare-02',
    replayed: false,
    fullResult: {
        commandId: receiverId,
        value: { results: [{ ok: true, commandId: 'rtc-absence-connect', value: { roomId: 'trial', clientId: 'private-other', sessionId: 'private-sent' } }] }
    }
};

interface ReplayOptions {
    readonly connection?: JsonComparisonObject;
    readonly connectRecord?: JsonComparisonObject;
    readonly receiver?: boolean;
}

function replay(changes: JsonComparisonObject, envelope: JsonComparisonObject = {}, options: ReplayOptions = {}) {
    const commandId = 'distributed-dist-trial-start-github-01-rtc-absence-wait-recipe';
    const value = {
        transport: 'realtime',
        connection: 'absenceRtc',
        actor: 'private-client',
        laneId: 'realtime',
        roomId: 'trial',
        roomRef,
        peerIds,
        selection,
        status: 'sent',
        results,
        ...changes
    };
    const connect = {
        ok: true,
        kind: 'rtc.connect',
        commandId: 'rtc-absence-connect',
        ...options.connectRecord,
        value: { roomId: 'trial', clientId: 'private-client', sessionId: 'private-self', ...options.connection }
    };
    const send = { commandId: 'rtc-absence-send-control', kind: 'rtc.send', ok: false, status: 'failed', value, ...envelope };
    const fullResult = { commandId, ok: false, value: { results: [connect, send] } };
    const rows = [{ commandId, agentId, replayed: false, fullResult }];
    return computeFleetReceipts({
        runId: 'trial',
        roster: { github: [agentId], cloudflare: ['cloudflare-02'] },
        rows: options.receiver ? [...rows, connectedReceiver] : rows,
        events: []
    });
}

it('retains the accepted identity at selection and counts missing participants separately in offline replay', () => {
    const report = replay({ selection: { ...selection, room: { ...room, acceptedLayoutIdentity: layout } } });
    expect(report.agents[0].selection.room).toMatchObject({ acceptedLayoutIdentity: layout });
    expect(report.diagnosis.sendLayouts).toEqual({ status: 'incomplete', groups: [{ identity: layout, agents: 1 }], missing: 1 });
    expect(diagnose({ runId: 'trial', ...report })).toEqual(report.diagnosis);
});

it('rejects a stored room-ready selection with more ready peers than declared targets', () => {
    const selected = replay({
        selection: { source: 'room-ready', room: { ...room, acceptedLayoutIdentity: layout } },
        peerIds: room.readyPeerIds,
        results: [{ ...results[0], peerId: 'private-ready' }, results[1]]
    });
    const [agent] = selected.agents;
    expect(agent.selection.status).toBe('observed');
    const altered = {
        ...agent,
        selection: { ...agent.selection, room: { ...agent.selection.room, readyPeers: 3 } }
    };
    diagnose({ runId: 'trial', ...selected, agents: [altered] }, 2);
});

it.each([{ ...layout, version: 1.5 }, { ...layout, session: 'private-secret' }])(
    'rejects malformed layout evidence without exposing extra fields %#',
    (acceptedLayoutIdentity) => {
        const report = replay({ selection: { ...selection, room: { ...room, acceptedLayoutIdentity } } });
        expect(report.agents[0].selection.status).toBe('invalid');
        expect(JSON.stringify(report)).not.toContain('private-secret');
    }
);

it('separates explicit send omissions from selected non-sends and unresolved recipients', () => {
    const report = replay({});
    const omissions = { ready: 1, desiredNotReady: 1, outsideDesired: 1, unknownSelection: 0 };
    expect(report.agents[0]).toMatchObject({ selectedResults: 2, selection: { status: 'observed', omissions } });
    expect(report.diagnosis).toMatchObject({
        targets: 5,
        selectedResults: 2,
        withoutResult: 3,
        affectedAgents: 1,
        notSent: 1,
        sentWithoutReceipt: 0,
        selectionAgents: { observed: 1, missing: 0, invalid: 0 },
        omissions
    });
    expect(report.passed).toBe(false);
    expect(JSON.stringify(report)).not.toContain('private-');
    expect(diagnose({ runId: 'trial', ...report })).toEqual(report.diagnosis);
});

it('matches room-ready as sets and keeps absent evidence unknown even with outcomes', () => {
    const ready = replay({ selection: { source: 'room-ready', room }, peerIds: [...room.readyPeerIds].reverse(), results: [results[1]] }, {
        ok: true,
        status: 'ok'
    });
    expect(ready.diagnosis).toMatchObject({ selectedResults: 1, omissions: { ready: 1, unknownSelection: 0 } });
    const historical = replay({ selection: undefined });
    expect(historical.agents[0]).toMatchObject({ selectedResults: 2, selection: { status: 'missing', omissions: { unknownSelection: 3 } } });
    expect(historical.delivery).toEqual(replay({}).delivery);
});

it.each([
    { selection: { source: 'room-ready', room } },
    { selection: { source: 'global-ready', room } },
    { selection: { source: 'explicit', room: { ...room, laneId: 'other' } } },
    { selection: { source: 'explicit', room, actor: 'other' } },
    { selection: { source: 'explicit', room: { ...room, state: 'private-state' } } },
    { selection: { source: 'explicit', room: { ...room, readyPeerIds: ['private-outside'] } } },
    { selection: { source: 'explicit', room: { ...room, desiredPeerIds: [...room.desiredPeerIds, 'private-self'] } } },
    { selection: { source: 'explicit', room: { ...room, readyPeerIds: ['private-ready', 'private-ready'] } } },
    { selection: { source: 'explicit', room: { ...room, desiredPeerIds: [...room.desiredPeerIds, ' '] } } }
])('rejects inconsistent selection %# without erasing actual results', (changes) => {
    expect(replay(changes).agents[0]).toMatchObject({ selectedResults: 2, selection: { status: 'invalid', omissions: { unknownSelection: 3 } } });
});

it.each([
    { laneId: 'other' },
    { roomRef: { ...roomRef, workspaceId: 'foreign' } },
    { transport: 'messages.rtc' },
    { connection: 'other' },
    { actor: 'other' },
    { sendObservation: { commandId: 'other' } },
    { results: [results[0], results[0]] },
    { results: [{ ...results[0], laneId: 'other' }] },
    { results: [{ ...results[0], peerId: 'private-foreign' }] },
    { peerIds: [...peerIds, 'private-self'] },
    { peerIds: [...peerIds, 'private-outside'] }
])('withholds selected coverage for malformed or foreign result %#', (changes) => {
    const report = replay(changes);
    expect(report.agents[0]).toMatchObject({ selectedResults: null, selection: { status: 'invalid' } });
    expect(report.diagnosis.invalidResultAgents).toBe(1);
    expect(report.diagnosis.omissions.unknownSelection).toBe(report.agents[0].withoutResult);
    expect(report.passed).toBe(false);
});

it('keeps an unknown result distinct from an omission and a recognized non-send', () => {
    const invalid = { ...results[0], result: { status: 'invalid' } };
    const report = replay({ results: [invalid, results[1]] });
    expect(report.agents[0]).toMatchObject({ selectedResults: null, notSent: 0, withoutResult: 3, selection: { status: 'invalid' } });
    expect(report.diagnosis).toMatchObject({ invalidResultAgents: 1, notSent: 0, withoutResult: 3, omissions: { unknownSelection: 3 } });
    expect(report.delivery).toEqual(replay({}).delivery);
    expect(report.passed).toBe(false);
});

it('counts a recognized non-send once per declared peer and never alongside a send', () => {
    const duplicate = replay({ peerIds: [...peerIds, 'private-closed'], results: [...results, results[0], { ...results[0], peerId: 'private-sent' }] });
    expect(duplicate.agents[0]).toMatchObject({ selectedResults: null, notSent: 1 });
    expect(duplicate.diagnosis.notSent).toBe(1);
    expect(duplicate.passed).toBe(false);
});

it.each([
    { actor: 'private-other' },
    { connection: 'other' },
    { transport: 'other' },
    { laneId: 'other' },
    { status: 'failed' },
    { readiness: { ready: false } }
])('withholds attribution for contradictory final connection metadata %#', (connection) => {
    const report = replay({}, {}, { connection });
    expect(report.agents[0]).toMatchObject({ selectedResults: null, selection: { status: 'invalid', omissions: { unknownSelection: 3 } } });
    expect(report.diagnosis.omissions.unknownSelection).toBe(3);
    expect(report.delivery).toEqual(replay({}).delivery);
    expect(report.passed).toBe(false);
});

it.each([
    { connect: { rootCommandId: 'other' }, send: {} },
    { connect: {}, send: { rootCommandId: 'other' } },
    { connect: { runtimeId: 'private-runtime', generation: 1 }, send: { runtimeId: 'private-other', generation: 1 } },
    { connect: { runtimeId: 'private-runtime', generation: 1 }, send: { runtimeId: 'private-runtime', generation: 2 } }
])('withholds send readiness for conflicting final captures %# without changing delivery', ({ connect, send }) => {
    const report = replay({}, { capture: send }, { connectRecord: { capture: connect }, receiver: true });
    expect(report.diagnosis.sendReadiness['partially-ready']).toBe(0);
    expect(report.agents[0]).toMatchObject({ selectedResults: null, selection: { status: 'invalid', omissions: { unknownSelection: 3 } } });
    expect(report.agents[0].selection.room).toBeUndefined();
    expect(report.delivery.githubToCloudflare).toMatchObject({ sent: 1, received: 0, missing: 1 });
    expect(report.passed).toBe(false);
});

it('does not accept a replayed or wrong command', () => {
    for (const envelope of [{ replayed: true }, { kind: 'wait' }, { agentId: 'other' }]) {
        expect(replay({}, envelope).agents[0].selection.status).toBe('invalid');
    }
});

it('checks the recorded connection actor against the connected client', () => {
    const report = replay({}, {}, { connectRecord: { actor: 'other' } });
    expect(report.agents[0]).toMatchObject({ selectedResults: null, selection: { status: 'invalid', omissions: { unknownSelection: 3 } } });
});

it.each(['connecting', 'failed'])('rejects %s for an empty desired set', (state) => {
    const report = replay({ selection: { source: 'explicit', room: { state, desiredPeerIds: [], readyPeerIds: [] } } });
    expect(report.agents[0]).toMatchObject({ selectedResults: 2, selection: { status: 'invalid', omissions: { unknownSelection: 3 } } });
});

function diagnose(artifact: object, expectedStatus = 0) {
    const directory = mkdtempSync(join(tmpdir(), 'rtc-diagnosis-'));
    try {
        const path = join(directory, 'receipts.json');
        writeFileSync(path, JSON.stringify(artifact));
        const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/hosted-rallar/mixed-rtc/diagnose.ts', '--receipts', path], {
            encoding: 'utf8'
        });
        expect(result.stderr + result.stdout).not.toContain('private-');
        expect(result.status).toBe(expectedStatus);
        if (expectedStatus !== 0) {
            expect(result.stdout).toBe('');
            return undefined;
        }
        return JSON.parse(result.stdout);
    }
    finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

it('diagnoses the retained 134-target fleet without inventing selection from older observations', () => {
    const agents = Array.from({ length: 30 }, (_, index) => {
        const targets = index < 14 ? 5 : 4;
        const withoutResult = index < 5 ? 2 : index < 16 ? 1 : 0;
        const observationAgeMs = index === 0 ? 2086 : index === 15 ? 7075 : index === 16 ? 1434 : index === 29 ? 8637 : 3000;
        return {
            agentId: (index < 15 ? 'github-' : 'cloudflare-') + String(index + 1).padStart(2, '0'),
            targets,
            withoutResult,
            notSent: 0,
            sentWithoutReceipt: 0,
            noPeers: false,
            formation: {
                status: 'observed',
                observationAgeMs,
                withoutResultOutsideDesired: withoutResult,
                withoutResultInDesired: 0,
                declaredOutsideDesired: withoutResult,
                omissionsMatchOutsideDesired: true
            }
        };
    });
    const result = diagnose({
        agents,
        runId: 'private-run',
        planned: 30,
        ready: 30,
        unavailableAgents: [],
        diagnosis: { targets: 0 },
        payload: 'private-token'
    });
    expect(result).toMatchObject({
        targets: 134,
        selectedResults: 113,
        withoutResult: 21,
        affectedAgents: 16,
        notSent: 0,
        sentWithoutReceipt: 0,
        selectionAgents: { observed: 0, missing: 30, invalid: 0 },
        omissions: { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 21 },
        formation: { observedAgents: 16, matchingAgents: 16, withoutResultOutsideDesired: 21, minAgeMs: 2086, maxAgeMs: 7075 },
        fleetFormationAgeMs: { min: 1434, max: 8637 }
    });
});

it('keeps a failed no-peers command attributable and separate from delivery', () => {
    const sendObservation = {
        commandId: 'rtc-absence-send-control',
        kind: 'rtc.send',
        transport: 'realtime',
        durationMs: 1,
        ok: false,
        status: 'no-peers',
        errorCode: 'RALLAR_BB_RTC_NO_PEERS'
    };
    const send = { status: 'no-peers', results: [], sendObservation };
    expect(replay(send)).toMatchObject({
        passed: false,
        diagnosis: {
            selectedResults: 0,
            withoutResult: 5,
            notSent: 0,
            omissions: { ready: 2, desiredNotReady: 2, outsideDesired: 1, unknownSelection: 0 }
        }
    });
    expect(replay({ ...send, sendObservation: { ...sendObservation, errorCode: 'wrong' } }).diagnosis.invalidResultAgents).toBe(1);
});

it('refuses conflicting or duplicated stored counts and does not echo private values', () => {
    const report = replay({});
    const [agent] = report.agents;
    const artifact = { ...report, runId: 'private-run', payload: 'private-secret' };
    for (
        const patch of [
            { selectedResults: 4 },
            { withoutResult: -1 },
            { notSent: 5 },
            { agentId: 'cloudflare-02' },
            { selection: { status: 'missing', omissions: agent.selection.omissions } },
            {
                formation: {
                    status: 'observed',
                    observationAgeMs: 20,
                    withoutResultOutsideDesired: 3,
                    withoutResultInDesired: 0,
                    declaredOutsideDesired: 3,
                    omissionsMatchOutsideDesired: false
                }
            }
        ]
    ) {
        diagnose({ ...artifact, agents: [{ ...agent, ...patch }] }, 2);
    }
});

it('counts a sent result without a receipt only for a known recipient', () => {
    const report = replay({}, {}, { receiver: true, connection: { actor: 'private-client' } });
    expect(report.agents[0].sentWithoutReceipt).toBe(1);
    expect(report.diagnosis).toMatchObject({ selectedResults: 2, notSent: 1, withoutResult: 3, sentWithoutReceipt: 1 });
    expect(report.delivery.githubToCloudflare).toMatchObject({ sent: 1, received: 0, missing: 1 });
});

it.each([
    { state: 'open', readyPeerIds: room.readyPeerIds },
    { state: 'failed', readyPeerIds: room.readyPeerIds },
    { state: 'degraded', readyPeerIds: [] },
    { state: 'degraded', readyPeerIds: room.desiredPeerIds },
    { state: 'connecting', readyPeerIds: room.desiredPeerIds },
    { state: 'off', readyPeerIds: [] },
    { state: 'partial', readyPeerIds: room.readyPeerIds },
    { state: 'partial', readyPeerIds: [] },
    { state: 'partial', readyPeerIds: room.desiredPeerIds }
])('withholds all omission attribution for impossible $state readiness %#', ({ state, readyPeerIds }) => {
    const report = replay({ selection: { source: 'explicit', room: { ...room, state, readyPeerIds } } });
    const omissions = { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 3 };
    expect(report.agents[0]).toMatchObject({ selectedResults: 2, selection: { status: 'invalid', omissions } });
    expect(report.diagnosis).toMatchObject({ selectedResults: 2, invalidResultAgents: 0, withoutResult: 3, omissions });
});

it.each([
    { state: 'failed', readyPeerIds: [], ready: 0 },
    { state: 'degraded', readyPeerIds: ['private-ready'], ready: 1 },
    { state: 'open', readyPeerIds: room.desiredPeerIds, ready: 2 }
])('preserves valid $state selection evidence', ({ state, readyPeerIds, ready }) => {
    const report = replay({ selection: { source: 'explicit', room: { ...room, state, readyPeerIds } } });
    expect(report.agents[0].selection).toMatchObject({ status: 'observed', omissions: { ready, unknownSelection: 0 } });
});

it.each([
    { state: 'open', desiredPeerIds: [], readiness: 'empty-desired' },
    { state: 'connecting', desiredPeerIds: room.desiredPeerIds, readiness: 'none-ready' }
])('retains $readiness at selection even with zero targets and no returned rows', ({ state, desiredPeerIds, readiness }) => {
    const report = replay({
        status: 'no-peers',
        peerIds: [],
        results: [],
        selection: { source: 'room-ready', room: { state, desiredPeerIds, readyPeerIds: [] } }
    });
    expect(report.agents[0]).toMatchObject({
        targets: 0,
        noPeers: true,
        selection: { room: { state, desiredPeers: desiredPeerIds.length, readyPeers: 0, readiness } }
    });
    expect(report.diagnosis).toMatchObject({
        affectedAgents: 0,
        sendReadiness: { [readiness]: 1, 'unknown-room': 0 },
        noPeersReadiness: { [readiness]: 1, 'unknown-room': 0 }
    });
    expect(report.passed).toBe(false);
    expect(JSON.stringify(report)).not.toContain('private-');
    expect(diagnose({ runId: 'trial', ...report })).toEqual(report.diagnosis);
});

it('separates a ready room from returned rows and from the no-peers subset', () => {
    const report = replay({});
    expect(report.agents[0].selection).toMatchObject({
        room: { state: 'connecting', desiredPeers: 4, readyPeers: 2, readiness: 'partially-ready' }
    });
    expect(report.diagnosis).toMatchObject({
        sendReadiness: { 'partially-ready': 1 },
        noPeersReadiness: { 'partially-ready': 0 }
    });
    const explicit = replay({
        status: 'no-peers',
        results: [],
        peerIds: [],
        selection: {
            source: 'explicit',
            room: { ...room, state: 'open', readyPeerIds: room.desiredPeerIds }
        }
    });
    expect(explicit.diagnosis).toMatchObject({ noPeersReadiness: { 'fully-ready': 1 } });
});

it('keeps earlier formation separate when an older receipt observed selection but retained no room counts', () => {
    const report = replay({ status: 'no-peers', results: [], peerIds: [] });
    const [agent] = report.agents;
    const formation = {
        status: 'observed',
        observationAgeMs: 469,
        desiredPeers: 4,
        readyPeers: 0,
        readiness: 'none-ready',
        withoutResultOutsideDesired: 0,
        withoutResultInDesired: 0,
        declaredOutsideDesired: 0,
        omissionsMatchOutsideDesired: true
    };
    const selection = { status: 'observed', omissions: agent.selection.omissions };
    diagnose({ ...report, runId: 'trial', agents: [{ ...agent, noPeers: false, selection, formation }] }, 2);
    const result = diagnose({ ...report, runId: 'trial', agents: [{ ...agent, selection, formation }] });
    expect(result).toMatchObject({
        selectionAgents: { observed: 1 },
        sendReadiness: { 'unknown-room': 1, 'none-ready': 0 },
        noPeersReadiness: { 'unknown-room': 1, 'none-ready': 0 },
        fleetFormationAgeMs: { min: 469, max: 469 }
    });
});

it('rejects invalid room summaries instead of publishing contradictory readiness', () => {
    const report = replay({});
    const [agent] = report.agents;
    const snapshot = { state: 'connecting', desiredPeers: 4, readyPeers: 2, readiness: 'partially-ready' };
    for (
        const patch of [
            { state: 'private-state' },
            { state: 'open' },
            { readyPeers: 5 },
            { desiredPeers: 4.5 },
            { readiness: 'none-ready' },
            { readyPeers: 0, readiness: 'none-ready' },
            { peerIds: ['private-peer'] }
        ]
    ) {
        const selection = { ...agent.selection, room: { ...snapshot, ...patch } };
        diagnose({ ...report, runId: 'trial', agents: [{ ...agent, selection }] }, 2);
    }
});

it.each([
    { selection: undefined, status: 'missing' },
    { selection: { source: 'room-ready', room }, status: 'invalid' }
])('keeps $status room evidence unknown for no-peer sends', ({ selection, status }) => {
    const report = replay({ status: 'no-peers', peerIds: [], results: [], selection });
    expect(report.agents[0].selection.status).toBe(status);
    expect(report.agents[0].selection.room).toBeUndefined();
    expect(report.diagnosis.noPeersReadiness['unknown-room']).toBe(1);
    expect(diagnose({ runId: 'trial', ...report })).toEqual(report.diagnosis);
});
