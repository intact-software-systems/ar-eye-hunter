import type { GroupRef } from '../../../../../shared/api/group-types.ts';
import type { JsonComparisonObject } from '../../../../json-compare/compare-json-values.ts';
import { isIdentity } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import type { FleetEvidence, FleetIndex } from '../compute-participants.ts';
import { matchesIfRecorded } from '../decode-fleet-command-envelope.ts';
import {
    matchesCommandScope,
    matchesFleetCommandRuntime,
    type FleetCommandRuntime
} from '../decode-fleet-command-runtime.ts';
import { matchesFleetRoom } from '../decode-fleet-formation-diagnostic.ts';
import {
    isJsonObject,
    toMixedStartCommandId
} from '../decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from '../mixed-rtc-pair.ts';
import { decodeTimedEvent, type ReceiverHistory } from '../timing/compute-receiver-histories.ts';

export interface NegotiationSample {
    readonly event: JsonComparisonObject;
    readonly runtime: FleetCommandRuntime;
    readonly at: number;
    readonly payload: JsonComparisonObject;
}

export interface NegotiationHistory {
    readonly agentId: string;
    readonly roomRef: GroupRef;
    readonly samples: readonly NegotiationSample[];
    readonly start: number | null;
    readonly verdict: NegotiationSample | undefined;
    readonly readiness: 'ready' | 'timeout' | 'pending' | 'missing' | 'ambiguous';
    readonly session: string | undefined;
    readonly actor: string | undefined;
}

const wait = 'rallar.bb.rtc.readiness_wait_started';
const ready = 'rallar.bb.rtc.readiness_ready';
const timeout = 'rallar.bb.rtc.readiness_timeout';

export function decodeNegotiationHistories(evidence: FleetEvidence, index: FleetIndex): NegotiationHistory[] {
    const { runId, roster } = evidence;
    const observers = new Map<string, ReceiverHistory>();
    const samples = new Map<string, NegotiationSample[]>();
    for (const agentId of [...roster.github, ...roster.cloudflare]) {
        const scope = { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) };
        observers.set(agentId, { scope, agent: index.byId.get(agentId), barriers: [] });
        samples.set(agentId, []);
    }
    for (const row of evidence.events) {
        if (!isJsonObject(row) || !isIdentity(row.agentId)) {
            continue;
        }
        const observer = observers.get(row.agentId);
        if (!observer) {
            continue;
        }
        const sample = decodeTimedEvent(row, observer);
        const payload = sample?.event.payload;
        if (
            sample && isJsonObject(payload) && matchesCommandScope(payload, observer.scope) &&
            matchesIfRecorded(payload.topic, sample.event.topic) &&
            (!isJsonObject(payload.data) || matchesCommandScope(payload.data, observer.scope))
        ) {
            samples.get(row.agentId)?.push({ ...sample, payload });
        }
    }
    return Array.from(
        observers.values(),
        (observer) => decodeObserver(observer, samples.get(observer.scope.agentId) ?? [])
    );
}

function matchesConnect(sample: NegotiationSample): boolean {
    const { event, payload } = sample;
    return event.kind === 'diagnostic' && isJsonObject(event.control) && event.commandId === 'rtc-absence-connect' &&
        event.connection === 'absenceRtc' && event.transport === 'realtime' &&
        matchesIfRecorded(payload.commandId, event.commandId) &&
        matchesIfRecorded(payload.connection, event.connection) &&
        matchesIfRecorded(payload.transport, event.transport);
}

function isVerdict(sample: NegotiationSample, start: NegotiationSample, roomRef: GroupRef): boolean {
    const { event, payload } = sample;
    return (event.topic === ready || event.topic === timeout) && matchesConnect(sample) &&
        payload.ready === (event.topic === ready) &&
        sample.runtime.eventOrdinal > start.runtime.eventOrdinal && sample.at >= start.at &&
        isJsonObject(payload.room) && isJsonObject(payload.room.roomRef) && matchesFleetRoom(payload.room, roomRef);
}

interface Lifecycle {
    readonly data: JsonComparisonObject;
    readonly actor: string;
    readonly session: string;
}

export function decodeLifecycle(sample: NegotiationSample): Lifecycle | undefined {
    const { event, payload } = sample;
    if (
        event.topic !== 'rallar.browser.rtc.lifecycle' || event.kind !== 'diagnostic' ||
        event.connection !== 'absenceRtc' || event.transport !== 'realtime' || !isIdentity(event.actor) ||
        payload.actor !== event.actor || !matchesIfRecorded(payload.connection, event.connection) ||
        !matchesIfRecorded(payload.transport, event.transport) || !isJsonObject(payload.roomRef) ||
        !isJsonObject(payload.data) || !isJsonObject(payload.data.status) || !isIdentity(payload.data.status.sessionId)
    ) {
        return undefined;
    }
    return { data: payload.data, actor: event.actor, session: payload.data.status.sessionId };
}

function decodeObserver(observer: ReceiverHistory, all: NegotiationSample[]): NegotiationHistory {
    const { scope: { runId, agentId }, agent } = observer;
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    const empty = {
        agentId,
        roomRef,
        samples: [],
        start: null,
        verdict: undefined,
        session: undefined,
        actor: undefined
    };
    const starts = all.filter((sample) => sample.event.topic === wait && matchesConnect(sample));
    if (starts.length !== 1) {
        return { ...empty, readiness: starts.length ? 'ambiguous' : 'missing' };
    }
    const [start] = starts;
    const samples = all.filter((s) => matchesFleetCommandRuntime(s.runtime, start.runtime)).sort((a, b) =>
        a.runtime.eventOrdinal - b.runtime.eventOrdinal
    );
    const verdicts = samples.filter((s) => isVerdict(s, start, roomRef));
    const sessions = new Set<string>();
    const actors = new Set<string>();
    if (agent?.scopedConnection) {
        sessions.add(agent.session);
        actors.add(agent.client);
    }
    const ids = new Set<string>();
    for (const [i, sample] of samples.entries()) {
        if (ids.has(sample.runtime.eventId) || sample.runtime.eventOrdinal === samples[i - 1]?.runtime.eventOrdinal) {
            return { ...empty, readiness: 'ambiguous' };
        }
        ids.add(sample.runtime.eventId);
        const lifecycle = decodeLifecycle(sample);
        if (lifecycle) {
            sessions.add(lifecycle.session);
            actors.add(lifecycle.actor);
        }
    }
    if (verdicts.length > 1 || sessions.size > 1 || actors.size > 1) {
        return { ...empty, readiness: 'ambiguous' };
    }
    const [verdict] = verdicts;
    let readiness: NegotiationHistory['readiness'] = 'pending';
    if (verdict) {
        readiness = verdict.event.topic === ready ? 'ready' : 'timeout';
    }
    return {
        agentId,
        roomRef,
        samples,
        start: start.at,
        verdict,
        readiness,
        session: [...sessions][0],
        actor: [...actors][0]
    };
}

export function indexNegotiationSessions(histories: readonly NegotiationHistory[]): Map<string, string> {
    const agents = new Map<string, string>();
    const conflicts = new Set<string>();
    for (const { session, agentId } of histories) {
        if (!session) {
            continue;
        }
        if (agents.has(session)) {
            conflicts.add(session);
        }
        agents.set(session, agentId);
    }
    for (const session of conflicts) {
        agents.delete(session);
    }
    return agents;
}
