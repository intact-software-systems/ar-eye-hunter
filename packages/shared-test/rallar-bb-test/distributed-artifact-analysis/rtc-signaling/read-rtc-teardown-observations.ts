import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../shared/api/api-json-value.ts';

import { isNonEmptyText, isTextArray } from '../artifact-json-value-guards.ts';
import { decodeJsonlControlEventEnvelope } from '../decode-jsonl-control-envelopes.ts';

export interface RtcTeardownReportInput {
    readonly apiTimings: Iterable<string>;
    readonly lines: Iterable<string> | AsyncIterable<string>;
    readonly runId: string;
    readonly expectedAgents: number;
}

export interface AgentObservations {
    readonly sessions: Set<string>;
    readonly desired: Map<number, readonly string[]>;
    readonly closes: Map<string, Set<number>>;
    readonly sends: { at: number; data: ApiJsonObject; }[];
    readonly formations: { at: number; data: ApiJsonObject; }[];
    readonly receipts: { at: number; payload: ApiJsonObject; }[];
    readonly openingReceipts: { at: number; payload: ApiJsonObject; }[];
    readonly openingReceipt: boolean;
    readonly layoutReleases: Set<string>;
    openingLayout: number | undefined;
    closingLayout: number | undefined;
    outcome: number | undefined;
    cleanup: number | undefined;
    releasedBeforeCleanup: boolean;
    closed: 'after-release' | 'uncoordinated' | undefined;
}

interface ConvergenceObservation {
    readonly topic: ApiJsonValue | undefined;
    readonly payload: ApiJsonObject;
    readonly data: ApiJsonObject;
}

interface RtcTeardownObservations {
    readonly agents: readonly AgentObservations[];
    readonly malformedRows: number;
}

export async function readRtcTeardownObservations(input: RtcTeardownReportInput): Promise<RtcTeardownObservations> {
    const journal = new RtcTeardownJournal(input.runId);
    for await (const line of input.lines) {
        journal.record(line);
    }
    return { agents: [...journal.agents.values()], malformedRows: journal.malformedRows };
}

export class RtcTeardownJournal {
    readonly agents = new Map<string, AgentObservations>();
    malformedRows = 0;
    private readonly runId: string;

    constructor(runId: string) {
        this.runId = runId;
    }

    record(line: string): string | undefined {
        if (!line.trim()) {
            return;
        }
        const event = decodeEvent(line, this.runId);
        if (event === undefined) {
            this.malformedRows++;
            return;
        }
        if (!isApiJsonObject(event?.payload)) {
            return;
        }
        const agent = this.agents.get(event.agentId) ?? createAgentObservations();
        this.agents.set(event.agentId, agent);
        recordObservation(agent, event.atEpochMs, event.payload);
        return event.agentId;
    }
}

function decodeEvent(line: string, runId: string) {
    let row: ApiJsonValue;
    try {
        row = JSON.parse(line);
    }
    catch {
        return undefined;
    }
    if (!isApiJsonObject(row) || (row.runId !== undefined && row.runId !== runId)) {
        return undefined;
    }
    if (
        row.kind === 'step-result' || row.replayed === true ||
        (isApiJsonObject(row.value) && row.value.replayed === true)
    ) {
        return null;
    }
    return decodeJsonlControlEventEnvelope(row, runId).right;
}

function createAgentObservations(): AgentObservations {
    return {
        sessions: new Set(),
        desired: new Map(),
        closes: new Map(),
        sends: [],
        formations: [],
        receipts: [],
        openingReceipts: [],
        get openingReceipt() {
            return this.openingReceipts.length > 0;
        },
        layoutReleases: new Set(),
        openingLayout: undefined,
        closingLayout: undefined,
        outcome: undefined,
        releasedBeforeCleanup: false,
        closed: undefined,
        cleanup: undefined
    };
}

function recordObservation(agent: AgentObservations, at: number, event: ApiJsonObject) {
    const { payload, topic } = event;
    if (!isApiJsonObject(payload) || payload.replayed === true) {
        return;
    }
    if (topic === 'rallar.bb.barrier.resolved') {
        recordRelease(agent, at, payload);
        return;
    }
    const { data } = payload;
    if (event.connection === 'convergenceRtc' && topic === 'rallar.browser.cleanup.started') {
        // A later cleanup cannot repair an earlier cleanup observed before release.
        agent.releasedBeforeCleanup = (agent.cleanup === undefined || agent.releasedBeforeCleanup) &&
            agent.outcome !== undefined && agent.outcome <= at;
        agent.cleanup = Math.min(agent.cleanup ?? at, at);
        return;
    }
    if (!isApiJsonObject(data)) {
        return;
    }
    if (
        topic === 'rallar.browser.formation.changed' && isApiJsonObject(data.room) &&
        isTextArray(data.room.desiredPeerIds)
    ) {
        agent.formations.push({ at, data });
        agent.desired.set(at, data.room.desiredPeerIds);
    }
    if (topic === 'rallar.browser.rtc.signaling_diagnostics' && isNonEmptyText(data.localSessionId)) {
        agent.sessions.add(data.localSessionId);
    }
    if (event.connection === 'convergenceRtc') {
        recordConvergenceObservation(agent, at, { topic, payload, data });
    }
}

function recordConvergenceObservation(
    agent: AgentObservations,
    at: number,
    { topic, payload, data }: ConvergenceObservation
) {
    if (
        topic === 'rallar.browser.closed' && agent.cleanup !== undefined && at >= agent.cleanup &&
        data.status === 'closed' && data.connection === 'convergenceRtc' && data.disconnected === true &&
        Array.isArray(data.cleanupErrors) && data.cleanupErrors.length === 0
    ) {
        agent.closed = agent.releasedBeforeCleanup
            ? 'after-release'
            : 'uncoordinated';
    }
    if (topic === 'rallar.browser.rtc.lifecycle' && data.kind === 'lane-close' && isNonEmptyText(data.peerId)) {
        const times = agent.closes.get(data.peerId) ?? new Set<number>();
        agent.closes.set(data.peerId, times.add(at));
    }
    if (topic === 'rallar.browser.realtime.send_completed' && isSendOutcome(data)) {
        agent.sends.push({ at, data });
        return;
    }
    if (topic !== 'rallar.browser.realtime.message' || data.marker !== 'same-room-positive-control') {
        return;
    }
    switch (data.topic) {
        case 'black-box.convergence.closing':
            agent.receipts.push({ at, payload });
            break;
        case 'black-box.convergence.opening':
            agent.openingReceipts.push({ at, payload });
            break;
    }
}

function isSendOutcome({ status, peerIds, results }: ApiJsonObject): boolean {
    return status === 'sent' || (status === 'no-peers' && Array.isArray(peerIds) && peerIds.length === 0 &&
        Array.isArray(results) && results.length === 0);
}

function recordRelease(agent: AgentObservations, at: number, payload: ApiJsonObject) {
    const { barrierId, resolution } = payload;
    if (!isNonEmptyText(barrierId) || !isApiJsonObject(resolution) || resolution.outcome !== 'released') {
        return;
    }
    if (barrierId === 'outcomes-collected') {
        agent.outcome = Math.min(agent.outcome ?? at, at);
    }
    if (resolution.layoutStatus !== 'ready') {
        return;
    }
    if (/^opening-layout-\d+$/.test(barrierId)) {
        agent.layoutReleases.add(barrierId);
        agent.openingLayout = Math.min(agent.openingLayout ?? at, at);
    }
    if (/^closing-layout-\d+$/.test(barrierId)) {
        agent.layoutReleases.add(barrierId);
        agent.closingLayout = Math.min(agent.closingLayout ?? at, at);
    }
}
