import { describe, expect, it } from 'vitest';

import type { JsonComparisonObject } from '@shared-test/json-compare/compare-json-values.ts';
import { toMixedStartCommandId } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { computeFleetNegotiation } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/negotiation/compute-fleet-negotiation.ts';

import { createTrial } from '../create-trial.ts';

const runId = 'trial';
const a = 'github-01';
const b = 'cloudflare-02';
const input = { runId, roster: { github: [a], cloudflare: [b] }, rows: [] };
const roomRef = { ...mixedRtcRoomScope, groupId: runId };

function wait(agentId: string) {
    return {
        agentId,
        value: {
            topic: 'rallar.bb.rtc.readiness_wait_started',
            kind: 'diagnostic',
            eventId: 'start',
            connection: 'absenceRtc',
            transport: 'realtime',
            commandId: 'rtc-absence-connect',
            atEpochMs: 1000,
            history: { runtimeId: 'private-runtime', generation: 1, ordinal: 1 },
            control: { agentId, runId, rootCommandId: toMixedStartCommandId(runId, agentId) },
            payload: {}
        }
    };
}

function lifecycle(agentId: string, sessionId: string) {
    const topic = 'rallar.browser.rtc.lifecycle';
    return {
        agentId,
        value: {
            topic,
            kind: 'diagnostic',
            eventId: 'life',
            connection: 'absenceRtc',
            transport: 'realtime',
            atEpochMs: 1100,
            history: { runtimeId: 'private-runtime', generation: 1, ordinal: 2 },
            actor: 'private-actor-' + agentId,
            payload: { topic, roomRef, actor: 'private-actor-' + agentId, data: { kind: 'connected', status: { sessionId } } }
        }
    };
}

function timeout() {
    const start = wait(a);
    const rtc = {
        desiredPeerIds: ['private-b', 'private-c'],
        readyPeerIds: [],
        peers: [{ peerId: 'private-b', connection: { hasLocalDescription: true, hasRemoteDescription: false } }]
    };
    return {
        agentId: a,
        value: {
            ...start.value,
            topic: 'rallar.bb.rtc.readiness_timeout',
            eventId: 'timeout',
            atEpochMs: 21000,
            history: { ...start.value.history, ordinal: 10 },
            payload: { ready: false, room: { roomRef, rtc } }
        }
    };
}

const observers = [wait(a), lifecycle(a, 'private-a'), wait(b), lifecycle(b, 'private-b')];

describe('fleet negotiation replay', () => {
    it('retains desired but unobserved peers apart from partial negotiation without successful connect results', () => {
        const report = computeFleetNegotiation({ ...input, events: [timeout(), ...observers] });
        expect(report.observed).toBe(2);
        expect(report.agents[0]).toMatchObject({
            readiness: 'timeout',
            verdictMs: 20000,
            links: [
                {
                    peerAgentId: b,
                    desiredAtReadiness: true,
                    selectedAtSend: null,
                    evidence: 'partial',
                    snapshot: { localDescription: true, remoteDescription: false, ready: false }
                },
                { peerAgentId: null, evidence: 'none', snapshot: null }
            ]
        });
        expect(report.agents[1].readiness).toBe('pending');
        expect(JSON.stringify(report)).not.toContain('private');
    });
    it('rejects a different command run, replays, conflicting sessions and duplicate ordinals', () => {
        const target = wait(a);
        expect(computeFleetNegotiation({ ...input, runId: 'other', events: observers }).observed).toBe(0);
        expect(computeFleetNegotiation({ ...input, events: [{ ...target, replayed: true }] }).observed).toBe(0);
        const replacement = lifecycle(a, 'new');
        replacement.value.history.ordinal = 3;
        replacement.value.eventId = 'replacement';
        for (const event of [replacement, observers[1], target]) {
            const report = computeFleetNegotiation({ ...input, events: [...observers, event] });
            expect(report.agents[0]).toMatchObject({ readiness: 'ambiguous', links: [] });
        }
    });
});

function signal(ordinal: number, data: JsonComparisonObject, agentId = a) {
    const topic = 'rallar.browser.rtc.signaling_diagnostics';
    return {
        agentId,
        value: {
            topic,
            kind: 'diagnostic',
            eventId: 's' + ordinal,
            atEpochMs: 1000 + ordinal,
            history: { runtimeId: 'private-runtime', generation: 1, ordinal },
            payload: {
                topic,
                data: { localSessionId: agentId === a ? 'private-a' : 'private-b', peerSessionId: agentId === a ? 'private-b' : 'private-a', ...data }
            }
        }
    };
}

it('orders native descriptions, offers and ICE by observer ordinal, retaining replacement and attempt boundaries', () => {
    const identity = { peerConnectionId: { status: 'observed', value: 'private-first' } };
    const next = { peerConnectionId: { status: 'observed', value: 'private-second' } };
    const decision = {
        kind: 'native-signal-decision',
        signalType: 'Offer',
        disposition: 'remote-description-returned',
        offerId: 'private-offer',
        nativeIdentity: identity
    };
    const ice = {
        kind: 'native-state',
        trigger: 'ice-connection',
        native: { identity: next, state: { iceConnectionState: { status: 'observed', value: 'connected' } } }
    };
    const stale = signal(8, decision);
    stale.value.history.generation = 0;
    const events = [
        ...observers,
        signal(7, ice),
        signal(4, decision),
        signal(3, { kind: 'native-lifetime', action: 'created', native: { identity } }),
        signal(5, { ...decision, nativeIdentity: next, offerId: 'private-new' }),
        signal(6, {
            kind: 'native-state',
            trigger: 'signaling',
            native: { identity: next, state: { signalingState: { status: 'observed', value: 'have-local-offer' } } }
        }),
        stale,
        signal(9, { ...decision, disposition: 'private-unrecognized' }),
        signal(10, { ...decision, localSessionId: 'foreign' }),
        signal(11, { ...decision, signalType: 'Answer' }, b)
    ];
    const report = computeFleetNegotiation({ ...input, events });
    expect(report.agents[0].links[0]).toMatchObject({
        evidence: 'partial',
        milestones: [
            { stage: 'native-created', connection: 1, offer: null, offsetMs: 3 },
            { stage: 'Offer:remote-description-returned', connection: 1, offer: 1 },
            { stage: 'Offer:remote-description-returned', connection: 2, offer: 2 },
            { stage: 'have-local-offer', connection: 2 },
            { stage: 'ice-connected', connection: 2 }
        ]
    });
    expect(report.agents[1].links[0].milestones[0]).toMatchObject({ stage: 'Answer:remote-description-returned', offer: 1 });
    expect(JSON.stringify(report)).not.toContain('private');
});

function createDelivery() {
    const trial = createTrial([[1], [0]], 1);
    const first = trial.events[0];
    trial.events[0] = {
        agentId: first.agentId,
        value: { ...first.value, eventId: 'receipt', atEpochMs: 1200, history: { runtimeId: 'private-runtime', generation: 1, ordinal: 5 } }
    };
    return trial;
}

it('distinguishes a realtime lane observation from a verified control receipt', () => {
    const trial = createDelivery();
    const life = lifecycle(b, 'session-1');
    const lane = {
        ...life,
        value: {
            ...life.value,
            actor: 'client-1',
            payload: {
                ...life.value.payload,
                actor: 'client-1',
                data: { ...life.value.payload.data, kind: 'lane-open', peerId: 'session-0', laneId: 'realtime' }
            }
        }
    };
    const events = [wait(a), wait(b), lane, trial.events[0]];
    expect(computeFleetNegotiation({ ...trial, events }).agents[1].links[0]).toMatchObject({
        evidence: 'received-control',
        milestones: [{ stage: 'lane-open' }, { stage: 'received-control' }]
    });
    trial.events[0].value.payload.data.actor = 'impostor';
    expect(computeFleetNegotiation({ ...trial, events }).agents[1].links[0].evidence).toBe('lane-open');
    lane.value.payload.data.laneId = 'reliable';
    expect(computeFleetNegotiation({ ...trial, events }).agents[1].links).toEqual([]);
});

it('tracks additions and withdrawals separately from the actor’s actual selection and rejects a foreign diagnostic', () => {
    const formation = (ordinal: number, desiredPeerIds: string[]) => {
        const topic = 'rallar.browser.formation.changed';
        return {
            agentId: a,
            value: {
                topic,
                kind: 'diagnostic',
                eventId: 'f' + ordinal,
                atEpochMs: 1000 + ordinal,
                history: { runtimeId: 'private-runtime', generation: 1, ordinal },
                payload: { topic, atEpochMs: 1000 + ordinal, data: { roomRef, room: { desiredPeerIds, readyPeerIds: [] } } }
            }
        };
    };
    const topic = 'rallar.browser.realtime.send_started';
    const actor = 'private-actor-' + a;
    const selected = {
        agentId: a,
        value: {
            ...formation(6, []).value,
            topic,
            actor,
            connection: 'absenceRtc',
            transport: 'realtime',
            payload: { topic, atEpochMs: 1006, data: { roomRef, peerIds: ['private-b'] } }
        }
    };
    const foreign = signal(7, { kind: 'service-signal-route', signalType: 'Offer', disposition: 'policy-deny', roomRef: { ...roomRef, workspaceId: 'other' } });
    const events = [...observers, formation(3, ['private-b', 'private-c']), formation(4, ['private-b']), formation(5, ['private-b']), selected, foreign];
    expect(computeFleetNegotiation({ ...input, events }).agents[0].links).toMatchObject([
        { peerAgentId: b, selectedAtSend: true, evidence: 'none', milestones: [{ stage: 'desired' }, { stage: 'selected' }] },
        { peerAgentId: null, selectedAtSend: false, evidence: 'none', milestones: [{ stage: 'desired' }, { stage: 'withdrawn' }] }
    ]);
});

it('does not bind a lifecycle lane to a conflicting transport or a shared session', () => {
    const local = lifecycle(a, 'private-a');
    const lane = {
        ...local,
        value: {
            ...local.value,
            eventId: 'lane',
            history: { ...local.value.history, ordinal: 3 },
            payload: {
                ...local.value.payload,
                transport: 'other',
                data: { ...local.value.payload.data, kind: 'lane-open', peerId: 'private-b', laneId: 'realtime' }
            }
        }
    };
    expect(computeFleetNegotiation({ ...input, events: [...observers, lane] }).agents[0].links).toEqual([]);
    const collision = [wait(a), local, wait(b), lifecycle(b, 'private-a')];
    expect(computeFleetNegotiation({ ...input, events: collision }).observed).toBe(0);
});

it('leaves repeated peer description evidence unknown instead of choosing a snapshot by array order', () => {
    const verdict = timeout();
    const { peers } = verdict.value.payload.room.rtc;
    peers.push({ peerId: 'private-b', connection: { hasLocalDescription: true, hasRemoteDescription: true } });
    const report = computeFleetNegotiation({ ...input, events: [...observers, verdict] });
    expect(report.agents[0].links[0]).toMatchObject({ peerAgentId: b, desiredAtReadiness: true, snapshot: null });
});

it('does not promote a lane-open event without a local session to link evidence', () => {
    const life = lifecycle(a, 'private-a');
    const lane = {
        agentId: a,
        value: {
            ...life.value,
            eventId: 'lane',
            history: { ...life.value.history, ordinal: 3 },
            payload: { ...life.value.payload, data: { kind: 'lane-open', laneId: 'realtime', peerId: 'private-b' } }
        }
    };
    expect(computeFleetNegotiation({ ...input, events: [...observers, lane] }).agents[0].links).toEqual([]);
});

it('does not infer receiver identity from a result belonging to a different run', () => {
    const trial = createDelivery();
    const events = [wait(a), wait(b), trial.events[0]];
    expect(computeFleetNegotiation({ ...trial, events }).agents[1].links[0].evidence).toBe('received-control');
    const rows = trial.rows.map((row, i) => i === 1 ? { ...row, fullResult: { ...row.fullResult, runId: 'other' } } : row);
    expect(computeFleetNegotiation({ ...trial, rows, events }).agents[1].links).toEqual([]);
});

it.each([
    { runId: 'other' },
    { roomRef: { ...roomRef, workspaceId: 'other' } },
    { replayed: true }
])('excludes an ALM admission with conflicting nested command scope %j', (conflict) => {
    const identity = { typeId: 'rtc-signaling', msgId: 'message', traceId: 'trace', corrId: 'correlation' };
    const written = { ...identity, kind: 'signal-transport', senderId: 'private-a', disposition: 'admission', admission: 'admitted' };
    const admission = { ...identity, kind: 'admission-outcome', fromPeerId: 'private-a', outcome: 'committed', reason: 'admitted' };
    function diagnostic(agentId: string, data: JsonComparisonObject) {
        const topic = agentId === a ? 'rallar.browser.rtc.signaling_diagnostics' : 'rallar.browser.alm.inbound_diagnostics';
        return {
            agentId,
            value: {
                topic,
                kind: 'diagnostic',
                eventId: 'alm',
                atEpochMs: 1003,
                history: { runtimeId: 'private-runtime', generation: 1, ordinal: 3 },
                payload: { topic, data }
            }
        };
    }
    const sent = [...observers, diagnostic(a, written)];
    const events = [...sent, diagnostic(b, admission)];
    expect(computeFleetNegotiation({ ...input, events }).signalTransit.matchedAdmissions).toBe(1);
    const foreign = [...sent, diagnostic(b, { ...admission, ...conflict })];
    expect(computeFleetNegotiation({ ...input, events: foreign }).signalTransit.matchedAdmissions).toBe(0);
});
