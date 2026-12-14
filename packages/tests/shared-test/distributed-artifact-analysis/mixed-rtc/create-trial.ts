import type { JsonComparisonObject } from '@shared-test/json-compare/compare-json-values.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import type { FleetEvidence } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-participants.ts';

export interface TrialStart extends JsonComparisonObject {
    ok: boolean;
    fullResult: {
        commandId: string;
        ok: boolean;
        value: {
            results: [
                { ok: boolean; commandId: string; value: JsonComparisonObject; },
                { ok: boolean; commandId: string; kind: string; value: JsonComparisonObject; },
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

export interface TimedTrial extends FleetEvidence {
    readonly rows: TrialStart[];
    readonly events: readonly {
        readonly agentId: string;
        readonly value: JsonComparisonObject & {
            readonly atEpochMs: number;
            readonly history: { readonly generation: number; readonly ordinal: number; readonly runtimeId: string; };
        };
    }[];
}

export function createTrial(edges = [[1], [0, 2], [1]], local = 2): Trial {
    const plan = computeMixedFleet(String(local), String(edges.length - local));
    if (!plan) {
        throw new Error('Invalid fixture');
    }
    const agents = [...plan.roster.github, ...plan.roster.cloudflare];
    const rows = agents.map((_, index) => createTrialStart(agents, index, edges[index]));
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

function createTrialStart(agents: string[], index: number, peers: readonly number[]): TrialStart {
    const agentId = agents[index];
    const commandId = 'distributed-dist-trial-start-' + agentId + '-rtc-absence-wait-recipe';
    const peerIds = peers.map((peer) => 'session-' + peer);
    const results: TrialStart['fullResult']['value']['results'] = [
        { ok: true, commandId: 'rtc-absence-connect', value: { clientId: 'client-' + index, sessionId: 'session-' + index, roomId: 'trial' } },
        {
            commandId: 'mixed-connected',
            kind: 'barrier',
            ok: true,
            value: { barrierId: 'mixed-connected', outcome: 'released', arrivedAgentIds: agents }
        },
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

export function createTimedTrial(trial: Trial = createTrial()): TimedTrial {
    const arrivedAgentIds = [...trial.roster.github, ...trial.roster.cloudflare];
    const events = arrivedAgentIds.flatMap((agentId, index) => {
        const start = (index + 1) * 100_000;
        const release = { outcome: 'released', arrivedAgentIds };
        function record(ordinal: number, offset: number, event: JsonComparisonObject) {
            return {
                agentId,
                value: {
                    ...event,
                    eventId: 'e' + index + '-' + ordinal,
                    atEpochMs: start + offset,
                    history: { generation: 1, ordinal, runtimeId: 'runtime-' + index }
                }
            };
        }
        const arrived = { kind: 'event', topic: 'rallar.bb.barrier.arrived' };
        const resolved = { kind: 'event', topic: 'rallar.bb.barrier.resolved' };
        const layout = { agentId: 'session-' + index };
        const receipts = trial.events.filter((row) => row.agentId === agentId);
        return [
            record(1, 0, { ...arrived, payload: { barrierId: 'mixed-connected' } }),
            record(2, 10 + index % 3, { ...resolved, payload: { barrierId: 'mixed-connected', resolution: release } }),
            record(3, 20, { ...arrived, payload: { barrierId: 'mixed-layout-1', layout } }),
            record(4, 30, { ...resolved, payload: { barrierId: 'mixed-layout-1', resolution: { ...release, layoutStatus: 'incomplete' } } }),
            record(5, 35, { ...arrived, payload: { barrierId: 'mixed-layout-2', layout } }),
            record(7, 40, { ...resolved, payload: { barrierId: 'mixed-layout-2', resolution: { ...release, layoutStatus: 'ready' } } }),
            ...receipts.map((row, i) => index === 0 && i === 0 ? record(6, 39, row.value) : record(8 + i, 40 + index + 5 * i, row.value))
        ];
    });
    return { ...trial, events };
}
