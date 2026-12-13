import type { GroupRef } from '../../../../shared/api/group-types.ts';

import type {
    Agent,
    FleetEvidence,
    FleetIndex
} from './compute-participants.ts';
import {
    decodeFleetPeerIds,
    FORMATION_CHANGED,
    REALTIME_SEND_STARTED,
    toFleetFormationDiagnostic,
    toScopedFleetFormationDiagnostic,
    type DecodedFleetFormationDiagnostic,
    type FleetFormationDiagnostic,
    type RoomFleetFormationDiagnostic
} from './decode-fleet-formation-diagnostic.ts';
import { isJsonObject } from './decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export type FleetFormationComparison = ObservedFleetFormation | { readonly status: 'unknown'; };

interface ObservedFleetFormation {
    readonly status: 'observed';
    readonly observationAgeMs: number;
    readonly desiredPeers: number;
    readonly readyPeers: number;
    readonly readiness: 'empty-desired' | 'none-ready' | 'partially-ready' | 'fully-ready';
    readonly readyNotDeclared: number;
    readonly declaredNotReady: number;
    readonly desiredNotReady: number;
    readonly declaredOutsideDesired: number;
    readonly withoutResultInDesired: number;
    readonly withoutResultOutsideDesired: number;
    readonly omissionsMatchOutsideDesired: boolean;
}

export function computeFleetFormation(
    evidence: FleetEvidence,
    index: FleetIndex
): ReadonlyMap<string, ObservedFleetFormation> {
    const roomRef = { ...mixedRtcRoomScope, groupId: evidence.runId };
    const comparisons = new Map<string, ObservedFleetFormation>();
    for (const [agentId, diagnostics] of computeDiagnosticsByAgent(evidence, index)) {
        const agent = index.byId.get(agentId);
        if (agent?.targetsConsistent) {
            const comparison = computeAgentFormation(agent, diagnostics, roomRef);
            if (comparison) {
                comparisons.set(agentId, comparison);
            }
        }
    }
    return comparisons;
}

function computeDiagnosticsByAgent(
    evidence: FleetEvidence,
    index: FleetIndex
): ReadonlyMap<string, FleetFormationDiagnostic[]> {
    const byAgent = new Map<string, FleetFormationDiagnostic[]>();
    for (const row of evidence.events) {
        const diagnostic = isJsonObject(row) ? toFleetFormationDiagnostic(row) : undefined;
        if (!diagnostic || !index.byId.has(diagnostic.agentId)) {
            continue;
        }
        const agentDiagnostics = byAgent.get(diagnostic.agentId);
        if (agentDiagnostics) {
            agentDiagnostics.push(diagnostic);
        }
        else {
            byAgent.set(diagnostic.agentId, [diagnostic]);
        }
    }
    return byAgent;
}

function computeAgentFormation(
    agent: Agent,
    diagnostics: readonly FleetFormationDiagnostic[],
    roomRef: GroupRef
): ObservedFleetFormation | undefined {
    let send: DecodedFleetFormationDiagnostic | undefined;
    const snapshots: RoomFleetFormationDiagnostic[] = [];
    for (const diagnostic of diagnostics) {
        const scoped = toScopedFleetFormationDiagnostic(diagnostic, roomRef, agent.client);
        if (scoped.status === 'foreign') {
            continue;
        }
        if (diagnostic.topic === REALTIME_SEND_STARTED) {
            if (send || scoped.status === 'malformed') {
                return undefined;
            }
            send = scoped;
        }
        if (diagnostic.topic === FORMATION_CHANGED) {
            snapshots.push(scoped);
        }
    }
    if (!send || !matchesDeclaredTargets(agent, decodeFleetPeerIds(send.details.peerIds)?.strictSet)) {
        return undefined;
    }
    const snapshot = resolveLastSnapshot(snapshots, send.atEpochMs);
    return snapshot
        ? computeAgreement(agent, snapshot, send.atEpochMs)
        : undefined;
}

function resolveLastSnapshot(
    snapshots: readonly RoomFleetFormationDiagnostic[],
    sendAtEpochMs: number
): DecodedFleetFormationDiagnostic | undefined {
    let latest: RoomFleetFormationDiagnostic | undefined;
    let tied = false;
    for (const snapshot of snapshots) {
        if (snapshot.atEpochMs === undefined) {
            return undefined;
        }
        if (snapshot.atEpochMs > sendAtEpochMs) {
            continue;
        }
        if (latest?.atEpochMs === undefined || snapshot.atEpochMs > latest.atEpochMs) {
            latest = snapshot;
            tied = false;
        }
        else if (snapshot.atEpochMs === latest.atEpochMs) {
            tied = true;
        }
    }
    return latest?.status === 'scoped' && !tied ? latest : undefined;
}

function matchesDeclaredTargets(agent: Agent, declared: ReadonlySet<string> | undefined): boolean {
    return declared !== undefined && declared.size === agent.targets.length &&
        !declared.has(agent.session) && agent.targets.every((peerId) => declared.has(peerId));
}

function computeAgreement(
    agent: Agent,
    snapshot: DecodedFleetFormationDiagnostic,
    sendAtEpochMs: number
): ObservedFleetFormation | undefined {
    const room = snapshot.details.room;
    if (!isJsonObject(room)) {
        return undefined;
    }
    const desired = decodeFleetPeerIds(room.desiredPeerIds)?.strictSet;
    const ready = decodeFleetPeerIds(room.readyPeerIds)?.strictSet;
    if (!desired || desired.has(agent.session) || !ready || [...ready].some((peerId) => !desired.has(peerId))) {
        return undefined;
    }

    const declaredReady = agent.targets.filter((peerId) => ready.has(peerId)).length;
    const outsideDesired = agent.targets.filter((peerId) => !desired.has(peerId));
    const withoutResultOutsideDesired = outsideDesired.filter((peerId) => !agent.reported.has(peerId)).length;
    const withoutResultInDesired =
        agent.targets.filter((peerId) => desired.has(peerId) && !agent.reported.has(peerId)).length;
    return {
        status: 'observed',
        observationAgeMs: sendAtEpochMs - snapshot.atEpochMs,
        desiredPeers: desired.size,
        readyPeers: ready.size,
        readiness: resolveReadiness(desired.size, ready.size),
        readyNotDeclared: ready.size - declaredReady,
        declaredNotReady: agent.targets.length - declaredReady,
        desiredNotReady: desired.size - ready.size,
        declaredOutsideDesired: outsideDesired.length,
        withoutResultInDesired,
        withoutResultOutsideDesired,
        omissionsMatchOutsideDesired: withoutResultInDesired === 0 &&
            withoutResultOutsideDesired === outsideDesired.length
    };
}

function resolveReadiness(desiredPeers: number, readyPeers: number): ObservedFleetFormation['readiness'] {
    if (desiredPeers === 0) {
        return 'empty-desired';
    }
    if (readyPeers === 0) {
        return 'none-ready';
    }
    return readyPeers === desiredPeers ? 'fully-ready' : 'partially-ready';
}
